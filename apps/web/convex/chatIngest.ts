/* oxlint-disable eslint/max-lines -- cohesive chat ingestion module: batch upsert, heartbeat alerts, feedback pull and retention purge share one table family */
import { getOneFrom } from "convex-helpers/server/relationships";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import {
	CHAT_QUIET_MS,
	DECIDED_RETENTION_MS,
	FEEDBACK_RETENTION_MS,
	HEARTBEAT_SILENCE_MS,
	PENDING_RETENTION_MS,
	PURGE_BATCH,
} from "./lib/chat/constants.ts";
import {
	FEEDBACK_PULL_MAX,
	type FeedbackPullResponse,
	PARTNER_VENUES_MAX,
} from "./lib/chat/feedback.ts";
import { senderKeysOf } from "./lib/chat/senderKey.ts";
import {
	chatHeartbeat,
	chatSuggestionInput,
	type ChatSuggestionInput,
	type StoredPayload,
	type SuggestionCounts,
	toStoredEvent,
} from "./lib/chat/suggestion.ts";
import { allows, stateOf } from "./lib/chat/suggestionState.ts";
import {
	internalAction,
	internalMutation,
	internalQuery,
} from "./lib/functions.ts";
import { type JobResult, logJobRun } from "./lib/jobRun.ts";
import { displayName } from "./lib/names.ts";
import { unwrap } from "./lib/result.ts";
import { ACCESS_TIERS } from "./lib/roles.ts";
import { alertOnChange } from "./notify/alertOnChange.ts";
import { notify } from "./notify/notify.ts";
import { CHAT_INGEST_ONLINE_ALERT_KEY } from "./opsAlerts.ts";
import { formerPeople, peopleByTiers } from "./people.ts";

type StoredCited = Doc<"chatSuggestions">["citedMessages"];

/** Puts the person the sender's number belongs to in place of the key. Their
 *  name in the app wins over the one the chat shows. A match made earlier
 *  stays when the number no longer finds anyone. */
function citedWithPeople(
	cited: ChatSuggestionInput["citedMessages"],
	people: Map<string, Doc<"people">>,
	earlier: StoredCited = []
): StoredCited {
	const matched = new Map(
		earlier
			.filter(({ senderId }) => senderId !== undefined)
			.map((message) => [message.messageId, message])
	);
	return cited.map(({ senderKey, ...message }) => {
		const person =
			senderKey === undefined ? undefined : people.get(senderKey);
		return person
			? {
					...message,
					senderId: person._id,
					senderName: displayName(person),
				}
			: { ...message, ...matchOf(matched.get(message.messageId)) };
	});
}

function matchOf(
	message: StoredCited[number] | undefined
): Pick<StoredCited[number], "senderId" | "senderName"> | undefined {
	return message?.senderId === undefined
		? undefined
		: { senderId: message.senderId, senderName: message.senderName };
}

/** The people behind the senders of a batch, by sender key. */
async function sendersOf(
	context: MutationCtx,
	suggestions: ChatSuggestionInput[]
): Promise<Map<string, Doc<"people">>> {
	const secret = process.env.CHAT_INGEST_SECRET;
	const hasKeys = suggestions.some((suggestion) =>
		suggestion.citedMessages.some(({ senderKey }) => senderKey)
	);
	if (!secret || !hasKeys) return new Map();
	// The people the founder picker lists. An applicant is left out: anyone can
	// type a number into the sign-up form, so theirs proves nothing yet.
	const people = [
		...(await peopleByTiers(context, ACCESS_TIERS)),
		...(await formerPeople(context, [...ACCESS_TIERS, undefined])),
	];
	return senderKeysOf(people, secret);
}

function storedPayloadFor(
	input: ChatSuggestionInput,
	cited: StoredCited,
	matchedEventId: Id<"events"> | undefined
): StoredPayload {
	if (input.kind === "congrats") {
		const founder = cited.at(-1);
		return {
			kind: "congrats",
			congrats: founder?.senderId
				? {
						...input.payload,
						founderName: founder.senderName,
						founderId: founder.senderId,
					}
				: input.payload,
		};
	}
	if (input.kind === "opinion")
		return { kind: "opinion", opinion: input.payload };
	const event = toStoredEvent(input.payload);
	return {
		kind: "event",
		event: matchedEventId ? { ...event, matchedEventId } : event,
	};
}

export function bySourceKey(context: MutationCtx, sourceKey: string) {
	return getOneFrom(
		context.db,
		"chatSuggestions",
		"by_sourceKey",
		sourceKey,
		"sourceKey"
	);
}

type Cited = ChatSuggestionInput["citedMessages"][number];

function isNewer(message: Cited, than: Cited | undefined): boolean {
	if (!than) return true;
	// Send times are whole seconds, so ties happen: break them by id, so a
	// re-post in another order derives the same key.
	return message.sentAt === than.sentAt
		? message.messageId > than.messageId
		: message.sentAt > than.sentAt;
}

/** The id of the newest cited message, by send time. */
function newestMessageId(cited: Cited[]): string | undefined {
	let newest: Cited | undefined;
	for (const message of cited) if (isNewer(message, newest)) newest = message;
	return newest?.messageId;
}

type Target = {
	sourceKey: string;
	existing: Doc<"chatSuggestions"> | null;
	matchedEventId?: Id<"events">;
};

/**
 * The row a batch item updates or creates, or null when it is dropped. A
 * decided suggestion is never touched again. A change or cancellation of an
 * event the board already approved becomes a follow-up row of its own, keyed
 * by the newest message it cites, so a re-post updates that row. It points at
 * the approved event while that event exists.
 */
async function targetFor(
	context: MutationCtx,
	input: ChatSuggestionInput
): Promise<Target | null> {
	const existing = await bySourceKey(context, input.sourceKey);
	if (!existing || allows(existing, { type: "update" }, Date.now()))
		return { sourceKey: input.sourceKey, existing };
	return isFollowUp(existing, input)
		? followUpTarget(context, input, existing)
		: null;
}

/** A change or cancellation of an event the board approved. */
function isFollowUp(
	existing: Doc<"chatSuggestions">,
	input: ChatSuggestionInput
): boolean {
	return (
		stateOf(existing, Date.now()).kind === "becameEvent" &&
		input.kind === "event" &&
		input.payload.eventKind !== "new"
	);
}

async function followUpTarget(
	context: MutationCtx,
	input: ChatSuggestionInput,
	approved: Doc<"chatSuggestions">
): Promise<Target | null> {
	const newest = newestMessageId(input.citedMessages);
	if (newest === undefined) return null;
	const sourceKey = `${input.sourceKey}#${newest}`;
	const followUp = await bySourceKey(context, sourceKey);
	if (followUp && !allows(followUp, { type: "update" }, Date.now()))
		return null;
	const event = approved.eventId
		? await context.db.get(approved.eventId)
		: null;
	return {
		sourceKey,
		existing: followUp,
		...(event ? { matchedEventId: event._id } : {}),
	};
}

/**
 * A change merged into a pending new event is still a new event: it has to
 * be approved first. A cancellation stays a cancellation.
 */
function keepNewKind(
	payload: StoredPayload,
	existing: Doc<"chatSuggestions"> | null
): StoredPayload {
	const isChangeToNew =
		payload.kind === "event" &&
		payload.event.eventKind === "change" &&
		existing?.payload.kind === "event" &&
		existing.payload.event.eventKind === "new";
	return isChangeToNew
		? { kind: "event", event: { ...payload.event, eventKind: "new" } }
		: payload;
}

/** The bot's nightly batch. Upsert by source key; a decided suggestion is never touched again. */
export const upsertSuggestions = internalMutation({
	args: { suggestions: v.array(chatSuggestionInput), now: v.number() },
	handler: async (context, { suggestions, now }) => {
		let inserted = 0;
		let updated = 0;
		const insertedByKind: SuggestionCounts = {
			event: 0,
			congrats: 0,
			opinion: 0,
		};
		const senders = await sendersOf(context, suggestions);
		for (const input of suggestions) {
			const target = await targetFor(context, input);
			if (!target || target.existing?.reclassifiedAt !== undefined)
				continue;
			const citedMessages = citedWithPeople(
				input.citedMessages,
				senders,
				target.existing?.citedMessages
			);
			const fields = {
				kind: input.kind,
				payload: keepNewKind(
					storedPayloadFor(
						input,
						citedMessages,
						target.matchedEventId
					),
					target.existing
				),
				citedMessages,
				confidence: input.confidence,
			};
			if (target.existing) {
				await context.db.patch(target.existing._id, fields);
				updated += 1;
			} else {
				await context.db.insert("chatSuggestions", {
					...fields,
					sourceKey: target.sourceKey,
					status: "pending",
					firstSeenAt: now,
				});
				inserted += 1;
				insertedByKind[input.kind] += 1;
			}
		}
		if (inserted > 0)
			await notify(context, "chatSuggestionsReady", insertedByKind);
		return { inserted, updated };
	},
});

/** The bot's report after its nightly run: how the chat is doing, kept in one
 *  row, and how the run went, which goes to the log. */
export const recordHeartbeat = internalMutation({
	args: { heartbeat: chatHeartbeat, now: v.number() },
	handler: async (context, { heartbeat, now }) => {
		const existing = await context.db.query("chatIngestStatus").first();
		const { outcome, ...status } = heartbeat;
		const row = { ...status, receivedAt: now };
		await (existing
			? context.db.replace(existing._id, row)
			: context.db.insert("chatIngestStatus", row));
		const { event, congrats, opinion } = heartbeat.counts;
		await logJobRun(context, {
			job: "chatBot",
			count: event + congrats + opinion,
			...(outcome === "failed" && { failed: "incomplete" }),
		});
		return null;
	},
});

type HeartbeatProblem = "logged-out" | "silent" | "disconnected" | "quiet";

/** What is wrong with the bot, most serious first. A report that is too old
 *  says nothing about the connection, so silence comes before it. */
function problemOf(
	row: Doc<"chatIngestStatus">,
	now: number
): HeartbeatProblem | null {
	if (row.loggedOut) return "logged-out";
	if (now - row.receivedAt > HEARTBEAT_SILENCE_MS) return "silent";
	if (!row.connected) return "disconnected";
	if (
		row.lastMessageAt !== undefined &&
		now - row.lastMessageAt > CHAT_QUIET_MS
	)
		return "quiet";
	return null;
}

export const heartbeatState = internalQuery({
	args: { now: v.number() },
	handler: async (context, { now }) => {
		const row = await context.db.query("chatIngestStatus").first();
		// Before the bot has ever reported there is nothing to alert about.
		return row
			? { problem: problemOf(row, now), receivedAt: row.receivedAt }
			: { problem: null, receivedAt: null };
	},
});

const PROBLEM_COPY: Record<HeartbeatProblem, { title: string; body: string }> =
	{
		"logged-out": {
			title: "Chat bot logged out",
			body: "The bot's phone unlinked it. Relink it on the server (see the runbook).",
		},
		silent: {
			title: "Chat bot offline",
			body: "No report from the chat bot for over 48 hours. Check the bot's phone and the server.",
		},
		disconnected: {
			title: "Chat bot disconnected",
			body: "The bot reports it is not connected to the chat. Check the bot's phone and the server (see the runbook).",
		},
		quiet: {
			title: "Bot didn't see any chat message for a week",
			body: "It may just be a quiet week. If people did write in the chat, check that the bot is still in the group (see the runbook).",
		},
	};

const FINE_AGAIN_COPY = {
	title: "Chat bot hears the chat again",
	body: "Nothing to do.",
};

/** Board alert when the bot is logged out, goes silent, loses the chat or hears nothing; "resolved" when it is fine again. Same dedupe as the occupancy counter (`opsAlerts`). */
export const checkHeartbeat = internalAction({
	args: {},
	handler: async (context): Promise<JobResult> => {
		const { problem } = await context.runQuery(
			internal.chatIngest.heartbeatState,
			{ now: Date.now() }
		);
		unwrap(
			await alertOnChange(context, {
				key: CHAT_INGEST_ONLINE_ALERT_KEY,
				fingerprint: problem ?? "",
				kind: "chatIngestAlert",
				// "resolved" comes exactly when the fingerprint is "": no problem.
				payloadFor: () => ({
					...(problem === null
						? FINE_AGAIN_COPY
						: PROBLEM_COPY[problem]),
					resolved: problem === null,
					tag: CHAT_INGEST_ONLINE_ALERT_KEY,
				}),
			})
		);
		return {};
	},
});

/** Deletes up to one batch of `status` rows older than `cutoff` (by first
 *  sight while pending, else by decision) and returns how many. Deleting
 *  shrinks the index range, so each `.take()` reads new rows. */
async function purgeBatch(
	context: MutationCtx,
	status: Doc<"chatSuggestions">["status"],
	cutoff: number
): Promise<number> {
	const rows =
		status === "pending"
			? await context.db
					.query("chatSuggestions")
					.withIndex("by_status_firstSeenAt", (range) =>
						range.eq("status", status).lt("firstSeenAt", cutoff)
					)
					.take(PURGE_BATCH)
			: await context.db
					.query("chatSuggestions")
					.withIndex("by_status_decidedAt", (range) =>
						range.eq("status", status).lt("decidedAt", cutoff)
					)
					.take(PURGE_BATCH);
	for (const row of rows) await context.db.delete(row._id);
	return rows.length;
}

// dry-ignore -- bounded index purge on chatFeedback by recordedAt; shares shape with confirmToken purge but targets a distinct table and index
async function purgeFeedbackBatch(
	context: MutationCtx,
	cutoff: number
): Promise<number> {
	const rows = await context.db
		.query("chatFeedback")
		.withIndex("by_recordedAt", (range) => range.lt("recordedAt", cutoff))
		.take(PURGE_BATCH);
	for (const row of rows) await context.db.delete(row._id);
	return rows.length;
}

/** Recent board feedback for chat-ingest calibration plus distinct partner venues from the 90-day window. */
export const readFeedback = internalQuery({
	args: { since: v.number(), now: v.optional(v.number()) },
	handler: async (
		context,
		{ since, now = Date.now() }
	): Promise<FeedbackPullResponse> => {
		const recentRows = await context.db
			.query("chatFeedback")
			.withIndex("by_recordedAt", (range) =>
				range.gt("recordedAt", since)
			)
			.order("desc")
			.take(FEEDBACK_PULL_MAX);
		const feedback = recentRows.map((row) => ({
			signal: row.signal,
			originalKind: row.originalKind,
			correctedKind: row.correctedKind,
			...(row.originalPlace !== undefined && {
				originalPlace: row.originalPlace,
			}),
			...(row.correctedLocation !== undefined && {
				correctedLocation: row.correctedLocation,
			}),
			excerpt: row.excerpt,
			recordedAt: row.recordedAt,
		}));
		const locationRows = context.db
			.query("chatFeedback")
			.withIndex("by_signal_recordedAt", (range) =>
				range
					.eq("signal", "locationEdited")
					.gte("recordedAt", now - FEEDBACK_RETENTION_MS)
			)
			.order("desc");
		const venues = new Set<string>();
		for await (const row of locationRows) {
			if (
				row.correctedLocation !== undefined &&
				row.correctedLocation.trim() !== ""
			) {
				venues.add(row.correctedLocation);
				if (venues.size >= PARTNER_VENUES_MAX) break;
			}
		}
		return { feedback, partnerVenues: [...venues] };
	},
});

/** Rejected and handled suggestions are kept 30 days after the decision;
 *  suggestions nobody decided, 60 days after the bot first sent them;
 *  feedback entries, 90 days after recording. */
export const purgeExpired = internalMutation({
	args: { now: v.optional(v.number()) },
	handler: async (context, { now = Date.now() }): Promise<JobResult> => {
		const counts = [
			await purgeBatch(context, "rejected", now - DECIDED_RETENTION_MS),
			await purgeBatch(context, "done", now - DECIDED_RETENTION_MS),
			await purgeBatch(context, "pending", now - PENDING_RETENTION_MS),
			await purgeFeedbackBatch(context, now - FEEDBACK_RETENTION_MS),
		];
		return {
			count: counts.reduce((sum, count) => sum + count, 0),
			...(counts.some((count) => count === PURGE_BATCH) && { next: {} }),
		};
	},
});
