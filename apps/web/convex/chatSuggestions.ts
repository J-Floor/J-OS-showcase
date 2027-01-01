/* oxlint-disable eslint/max-lines -- the suggestion mutations share one decide path (pending check, the activity row, the TV sync); they read together */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { entityKey } from "./lib/activity/entry.ts";
import { logActivity } from "./lib/activity/log.ts";
import { checkCongrats, congratsLink } from "./lib/chat/congratsSlide.ts";
import { CONGRATS_TV_MS, OPINION_TV_MS } from "./lib/chat/constants.ts";
import { FEEDBACK_EXPORT_MAX, recordFeedback } from "./lib/chat/feedback.ts";
import { keptMessages } from "./lib/chat/opinionDraft.ts";
import {
	convertPayload,
	type StoredPayload,
	suggestionKind,
	suggestionLabel,
	suggestionStatus,
	suggestionSummary,
} from "./lib/chat/suggestion.ts";
import {
	aboutOf,
	stateOf,
	storedAs,
	type SuggestionEvent,
	transition,
} from "./lib/chat/suggestionState.ts";
import { insertEvent } from "./lib/events/insertEvent.ts";
import { normalizeLocation } from "./lib/events/location.ts";
import { can } from "./lib/functions.ts";
import { getOrRefuse, refuse, unwrap } from "./lib/result.ts";
import { refuseIfTvFull, removeChatFromTv } from "./lib/tv/chatSlideSource.ts";
import { checkNewPicture } from "./lib/tv/checkImage.ts";
import { checkLength, DESCRIPTION_MAX, NAME_MAX } from "./lib/validate.ts";

const LIST_CAP = 500;

type Decided = Pick<Doc<"chatSuggestions">, "status" | "tvUntil"> & {
	decidedAt: number;
	decidedBy: Id<"people">;
};

/** The row a board member decides on, and the fields the decision writes on it. Refuses a decision its state does not allow. */
async function decide(
	context: MutationCtx,
	decision: { id: Id<"chatSuggestions">; decidedBy: Id<"people"> },
	eventFor: (row: Doc<"chatSuggestions">, now: number) => SuggestionEvent
): Promise<{ row: Doc<"chatSuggestions">; decided: Decided }> {
	const now = Date.now();
	const row = await getOrRefuse(context.db, decision.id, {
		type: "SuggestionNotFound",
	});
	const next = unwrap(transition(stateOf(row, now), eventFor(row, now)));
	return {
		row,
		decided: {
			...storedAs(next),
			decidedAt: now,
			decidedBy: decision.decidedBy,
		},
	};
}

/** The activity row for an approved suggestion, in the approve mutation's
 *  transaction. Its kind is the payload's own (`congrats` or `opinion`). */
async function logApproved(
	context: MutationCtx,
	id: Id<"chatSuggestions">,
	decidedBy: Id<"people">,
	payload: StoredPayload
): Promise<void> {
	await logActivity(context, {
		kind: "chatSuggestion.approved",
		actorId: decidedBy,
		entity: entityKey("chatSuggestions", id),
		label: suggestionLabel({ payload }),
		details: { type: "chat", suggestionKind: payload.kind },
	});
}

/** Closes a pending suggestion: its status, who decided and when, and the
 *  log row that names the close. `reject` and `markDone` both use it. */
async function closeSuggestion(
	context: MutationCtx,
	id: Id<"chatSuggestions">,
	decidedBy: Id<"people">,
	type: "reject" | "markDone"
): Promise<null> {
	const { row, decided } = await decide(context, { id, decidedBy }, () => ({
		type,
	}));
	// The picture goes with the close: its blob is deleted by the row's trigger.
	await context.db.patch(id, { ...decided, pictureId: undefined });
	const shared = {
		actorId: decidedBy,
		entity: entityKey("chatSuggestions", id),
		label: suggestionLabel(row),
		details: { type: "chat" as const, suggestionKind: row.kind },
	};
	await (type === "reject"
		? logActivity(context, { ...shared, kind: "chatSuggestion.rejected" })
		: logActivity(context, { ...shared, kind: "chatSuggestion.done" }));
	if (type === "reject") {
		await recordFeedback(context, row, {
			signal: "rejected",
			originalKind: row.originalKind ?? row.kind,
			correctedKind: "none",
		});
	}
	return null;
}

export const get = can("view")
	.the("Applications")
	.asQuery({
		args: { id: v.id("chatSuggestions") },
		handler: async (context, { id }) => context.db.get(id),
	});

export const changeKind = can("manage")
	.the("Applications")
	.viaCli({
		command: "suggestions.change-kind",
		entity: "suggestion",
		done: "reclassified",
		action: "update",
		target: "id",
		approval: [],
		describe:
			"Change the kind of a pending chat suggestion (event, congrats, or opinion).",
		whenToUse:
			"Use when the chat bot extracted a suggestion as the wrong kind, such as an opinion extracted as an event.",
		next: ["suggestions.list"],
	})
	.asMutation({
		args: {
			id: v.id("chatSuggestions"),
			kind: suggestionKind,
		},
		handler: async (context, { id, kind }): Promise<void> => {
			const now = Date.now();
			const row = await getOrRefuse(context.db, id, {
				type: "SuggestionNotFound",
			});
			if (row.kind === kind) return;
			const nextPayload = convertPayload(row, kind);
			const nextAbout = aboutOf(nextPayload);
			unwrap(
				transition(stateOf(row, now), {
					type: "changeKind",
					about: nextAbout,
				})
			);
			const originalKind = row.originalKind ?? row.kind;
			await context.db.patch(id, {
				kind,
				payload: nextPayload,
				originalKind,
				reclassifiedAt: now,
				reclassifiedBy: context.viewer._id,
			});
			if (kind !== originalKind) {
				await recordFeedback(context, row, {
					signal: "reclassified",
					originalKind,
					correctedKind: kind,
					recordedAt: now,
				});
			}
			await logActivity(context, {
				kind: "chatSuggestion.reclassified",
				actorId: context.viewer._id,
				entity: entityKey("chatSuggestions", id),
				label: suggestionLabel({ payload: nextPayload }),
				details: {
					type: "chat",
					suggestionKind: kind,
					previousKind: row.kind,
				},
			});
		},
	});

export const list = can("view")
	.the("Applications")
	.viaCli({
		command: "suggestions.list",
		entity: "suggestion",
		done: "listed",
		action: "list",
		target: "none",
		describe:
			"List suggestions taken from chat, optionally filtered by status.",
		whenToUse:
			"Use when the board asks what chat has suggested (a congratulations message, an opinion or an event) or what still waits for a decision.",
		row: { label: "summary", facts: ["status", "firstSeenAt"] },
		next: ["suggestions.approve", "suggestions.list-pending-events"],
	})
	.asQuery({
		args: { status: v.optional(suggestionStatus) },
		handler: async (context, { status }) => {
			const rows = status
				? context.db
						.query("chatSuggestions")
						.withIndex("by_status_firstSeenAt", (range) =>
							range.eq("status", status)
						)
				: context.db.query("chatSuggestions");
			const found = await rows.order("desc").take(LIST_CAP);
			return found.map((row) => ({
				...row,
				summary: suggestionSummary(row.payload),
			}));
		},
	});

export const listPendingEvents = can("view")
	.the("Applications")
	.viaCli({
		command: "suggestions.list-pending-events",
		entity: "suggestion",
		done: "listed",
		action: "list",
		target: "none",
		describe:
			"List the event suggestions from chat that nobody has decided yet.",
		whenToUse:
			"Use when the board asks which events chat has proposed that are still undecided. For all suggestion kinds, use suggestions list.",
		row: { label: "summary", facts: ["status", "firstSeenAt"] },
		next: ["suggestions.approve-event"],
	})
	.asQuery({
		args: {},
		handler: async (context) => {
			const found = await context.db
				.query("chatSuggestions")
				.withIndex("by_status_kind", (range) =>
					range.eq("status", "pending").eq("kind", "event")
				)
				.order("desc")
				.take(LIST_CAP);
			return found.map((row) => ({
				...row,
				summary: suggestionSummary(row.payload),
			}));
		},
	});

export const approveEvent = can("manage")
	.the("Applications")
	.viaCli({
		command: "suggestions.approve-event",
		entity: "event",
		done: "approved",
		action: "approve",
		target: "id",
		describe:
			"Approve a pending event suggestion and create the event from it. Pass an optional off-site location (omit for J floor). Its picture moves to the event, and with showOnTv the event's slide goes on the TV.",
		whenToUse:
			"Use when the board agrees that an event proposed in chat goes on the calendar. J floor creates it and schedules reminders to every community member once a board member approves. Pass link for its registration page and showOnTv to put it on the TV; the picture the bot posted with it is kept for the event.",
		approval: ["notify"],
		next: ["events.list"],
	})
	.asMutation({
		args: {
			id: v.id("chatSuggestions"),
			name: v.string(),
			startsAtLocal: v.string(),
			endsAtLocal: v.string(),
			description: v.optional(v.string()),
			location: v.optional(v.string()),
			link: v.optional(v.string()),
			/** The event's picture: the suggestion's own (see pictureUrl) or an upload. Without it the event has none. */
			pictureId: v.optional(v.id("_storage")),
			showOnTv: v.optional(v.boolean()),
		},
		handler: async (
			context,
			{ id, pictureId, showOnTv, ...event }
		): Promise<Id<"events">> => {
			const decidedBy = context.viewer._id;
			const { row, decided } = await decide(
				context,
				{ id, decidedBy },
				() => ({ type: "approve" })
			);
			if (row.payload.kind !== "event")
				refuse({ type: "SuggestionWrongKind" });
			if (
				event.startsAtLocal.trim() === "" ||
				event.endsAtLocal.trim() === ""
			)
				refuse({ type: "SuggestionTimesMissing" });
			// The event takes the picture first, so the row's trigger finds it held.
			const eventId = await insertEvent(context, {
				...event,
				createdBy: decidedBy,
				pictureId,
				heldBy: id,
				showOnTv,
			});
			await context.db.patch(id, {
				...decided,
				eventId,
				citedMessages: [],
				pictureId: undefined,
			});
			// The event row is the record of its creation: no event.created here.
			// The label is the stored name: insertEvent trims it.
			const created = await context.db.get(eventId);
			if (!created) refuse({ type: "EventNotFound" });
			await logActivity(context, {
				kind: "chatSuggestion.approved",
				actorId: decidedBy,
				entity: entityKey("chatSuggestions", id),
				related: entityKey("events", eventId),
				label: created.name,
				details: { type: "chat", suggestionKind: "event" },
			});
			const correctedLocation = normalizeLocation(event.location);
			const originalLocation = normalizeLocation(row.payload.event.place);
			if (
				correctedLocation !== originalLocation ||
				correctedLocation !== undefined
			) {
				await recordFeedback(context, row, {
					signal: "locationEdited",
					originalKind: row.originalKind ?? "event",
					correctedKind: "event",
					originalPlace: row.payload.event.place,
					correctedLocation,
				});
			}
			return eventId;
		},
	});

/** A cited message as the approved row keeps it: the review's doubt flag is not stored. */
function withoutDoubt<Message extends { isDoubted?: boolean }>(
	message: Message
): Omit<Message, "isDoubted"> {
	return Object.fromEntries(
		Object.entries(message).filter(([key]) => key !== "isDoubted")
	) as Omit<Message, "isDoubted">;
}

type CongratsApproval = {
	id: Id<"chatSuggestions">;
	row: Doc<"chatSuggestions">;
	decided: Decided;
	congrats: {
		founderName: string;
		founderId?: Id<"people">;
		quote: string;
		ask?: string;
	};
	milestoneType: string;
	pictureId: Id<"_storage"> | undefined;
	showOnTv: boolean | undefined;
};

/** The congrats as it is stored: the board's wording, the founder if they still exist, and the link when it goes on the TV. */
async function congratsPayload(
	context: MutationCtx,
	approval: CongratsApproval,
	link: string | undefined
): Promise<StoredPayload> {
	const { congrats, milestoneType } = approval;
	const { founderName, founderId, quote, ask } = congrats;
	// Someone erased while the sheet was open keeps only the name.
	const founder = founderId ? await context.db.get(founderId) : null;
	return {
		kind: "congrats",
		congrats: {
			milestoneType,
			founderName,
			...(founder ? { founderId: founder._id } : {}),
			quote,
			...(ask ? { ask } : {}),
			...(link ? { link } : {}),
		},
	};
}

/** Puts an approved congrats on the TV for two weeks: its text must fit, its picture must be a real image, and the TV must have room. */
async function showCongratsOnTv(
	context: MutationCtx,
	approval: CongratsApproval,
	payload: StoredPayload
): Promise<void> {
	const { id, row, decided, congrats, pictureId } = approval;
	const link = congratsLink(row.citedMessages);
	const fits = checkCongrats(
		row.citedMessages,
		congrats,
		pictureId !== undefined
	);
	if (fits.isErr()) refuse(fits.error);
	if (pictureId !== undefined) await checkNewPicture(context, pictureId, id);
	await refuseIfTvFull(context, id, {
		kind: "congrats",
		...congrats,
		link,
		pictureId,
	});
	await context.db.patch(id, {
		...decided,
		payload,
		pictureId,
	});
}

/** Approves a congrats: its wording, and when the board shows it, its link, picture and two weeks on the TV. Without showOnTv the picture goes. */
async function approveCongrats(
	context: MutationCtx,
	approval: CongratsApproval
): Promise<null> {
	const { id, row, decided, showOnTv } = approval;
	const { decidedBy } = decided;
	const link =
		showOnTv === true ? congratsLink(row.citedMessages) : undefined;
	const payload = await congratsPayload(context, approval, link);
	// Without showOnTv nothing goes on the TV, so the picture goes too.
	await (showOnTv === true
		? showCongratsOnTv(context, approval, payload)
		: context.db.patch(id, { ...decided, payload, pictureId: undefined }));
	await logApproved(context, id, decidedBy, payload);
	if (showOnTv === true)
		await context.scheduler.runAfter(0, internal.tvChat.syncChatSlide, {
			suggestionId: id,
		});
	return null;
}

/** The approval of a slide: an opinion's always goes on the TV, a congrats only when the board shows it. */
function approval(
	row: Doc<"chatSuggestions">,
	now: number,
	isForTv: boolean
): SuggestionEvent {
	if (row.kind === "opinion")
		return { type: "approve", tvUntil: now + OPINION_TV_MS };
	return isForTv
		? { type: "approve", tvUntil: now + CONGRATS_TV_MS }
		: { type: "approve" };
}

export const approve = can("manage")
	.the("Applications")
	.viaCli({
		command: "suggestions.approve",
		entity: "suggestion",
		done: "approved",
		action: "approve",
		target: "id",
		describe:
			"Approve a pending congratulations or opinion suggestion, with the wording the board chose. An opinion's slide shows on the TV for four weeks, and only the messages on it are kept. A congratulations slide shows for two weeks when showOnTv is set.",
		whenToUse:
			"Use when the board okays a congratulations message or an opinion taken from chat. For congratulations, pass showOnTv to put the slide on the TV for two weeks, with the link from the message and the picture given; without it nothing shows. An opinion's slide always shows, for four weeks, and its messages not on the slide are deleted from the record: read the opinion with suggestions list first and pass each message to keep, by messageId, with its exact words. For an event, use suggestions approve-event.",
		approval: ["delete"],
		approvalWhenArgs: ["opinion"],
		next: ["suggestions.list"],
	})
	.asMutation({
		args: {
			id: v.id("chatSuggestions"),
			congrats: v.optional(
				v.object({
					founderName: v.string(),
					founderId: v.optional(v.id("people")),
					quote: v.string(),
					ask: v.optional(v.string()),
				})
			),
			/** The congrats picture; a picture the row does not hold yet must be a real image no one else holds. */
			pictureId: v.optional(v.id("_storage")),
			/** Puts the slide on the TV for two weeks. Without it nothing shows and the picture is dropped. */
			showOnTv: v.optional(v.boolean()),
			opinion: v.optional(
				v.object({
					title: v.string(),
					messages: v.array(
						v.object({
							messageId: v.string(),
							text: v.string(),
						})
					),
				})
			),
		},
		handler: async (
			context,
			{ id, congrats, opinion, pictureId, showOnTv }
		): Promise<null> => {
			const decidedBy = context.viewer._id;
			const { row, decided } = await decide(
				context,
				{ id, decidedBy },
				(pending, now) => approval(pending, now, showOnTv === true)
			);
			if (row.payload.kind === "congrats" && congrats) {
				unwrap(checkLength(congrats.founderName, NAME_MAX));
				unwrap(checkLength(congrats.quote, DESCRIPTION_MAX));
				unwrap(checkLength(congrats.ask, DESCRIPTION_MAX));
				return approveCongrats(context, {
					id,
					row,
					decided,
					congrats,
					milestoneType: row.payload.congrats.milestoneType,
					pictureId,
					showOnTv,
				});
			}
			if (row.payload.kind === "opinion" && opinion) {
				unwrap(checkLength(opinion.title, NAME_MAX));
				const kept = keptMessages(row.citedMessages, opinion, {
					minMessages:
						row.reclassifiedAt === undefined ? undefined : 1,
				});
				if (kept.isErr()) refuse(kept.error);
				await refuseIfTvFull(context, id, {
					kind: "opinion",
					title: opinion.title,
					messages: kept.value,
				});
				const payload: StoredPayload = {
					kind: "opinion",
					opinion: { title: opinion.title },
				};
				await context.db.patch(id, {
					...decided,
					payload,
					citedMessages: kept.value.map(withoutDoubt),
				});
				await logApproved(context, id, decidedBy, payload);
				await context.scheduler.runAfter(
					0,
					internal.tvChat.syncChatSlide,
					{ suggestionId: id }
				);
				return null;
			}
			return refuse({ type: "SuggestionWrongKind" });
		},
	});

/** The picture a suggestion holds, as an address, or null when it holds none. */
export const pictureUrl = can("view")
	.the("Applications")
	.asQuery({
		args: { id: v.id("chatSuggestions") },
		handler: async (context, { id }): Promise<string | null> => {
			const row = await context.db.get(id);
			return row?.pictureId
				? await context.storage.getUrl(row.pictureId)
				: null;
		},
	});

export const reject = can("manage")
	.the("Applications")
	.viaCli({
		command: "suggestions.reject",
		entity: "suggestion",
		done: "rejected",
		action: "reject",
		target: "id",
		describe: "Reject a pending suggestion from chat.",
		whenToUse:
			"Use when the board decides a chat suggestion should not go ahead. The suggestion stays on record as rejected.",
		approval: [],
	})
	.asMutation({
		args: { id: v.id("chatSuggestions") },
		handler: (context, { id }): Promise<null> =>
			closeSuggestion(context, id, context.viewer._id, "reject"),
	});

export const markDone = can("manage")
	.the("Applications")
	.viaCli({
		command: "suggestions.mark-done",
		entity: "suggestion",
		done: "marked done",
		action: "mark done",
		target: "id",
		describe: "Mark a pending suggestion about an existing event as done.",
		whenToUse:
			"Use when the board closes a chat suggestion about an existing event, so it leaves the open list. For a new event, use suggestions approve-event.",
		approval: [],
	})
	.asMutation({
		args: { id: v.id("chatSuggestions") },
		handler: (context, { id }): Promise<null> =>
			closeSuggestion(context, id, context.viewer._id, "markDone"),
	});

export const remove = can("manage")
	.the("Applications")
	.viaCli({
		command: "suggestions.remove",
		entity: "suggestion",
		done: "removed",
		action: "delete",
		target: "id",
		describe:
			"Delete an approved congratulations or opinion suggestion from the record. An opinion's slide leaves the TV.",
		whenToUse:
			"Use when the board wants an approved chat suggestion removed for good. An opinion's slide leaves the TV with it. J floor deletes it once a board member approves the delete.",
		approval: ["delete"],
		next: ["suggestions.list"],
	})
	.asMutation({
		args: { id: v.id("chatSuggestions") },
		handler: async (context, { id }): Promise<null> => {
			const row = await getOrRefuse(context.db, id, {
				type: "SuggestionNotFound",
			});
			unwrap(transition(stateOf(row, Date.now()), { type: "delete" }));
			// Read before the delete, so the label survives it.
			await removeChatFromTv(context, id);
			await context.db.delete(id);
			await logActivity(context, {
				kind: "chatSuggestion.deleted",
				actorId: context.viewer._id,
				entity: entityKey("chatSuggestions", id),
				label: suggestionLabel(row),
				details: { type: "chat", suggestionKind: row.kind },
			});
			return null;
		},
	});

export const exportFeedback = can("view")
	.the("Applications")
	.viaCli({
		command: "suggestions.export-feedback",
		entity: "feedback",
		done: "exported",
		action: "list",
		target: "none",
		describe:
			"Export recent board corrections to chat extraction for evaluation.",
		whenToUse: "Use when evaluating or tuning chat extraction accuracy.",
	})
	.asQuery({
		args: {},
		handler: async (context) =>
			context.db
				.query("chatFeedback")
				.withIndex("by_recordedAt")
				.order("desc")
				.take(FEEDBACK_EXPORT_MAX),
	});
