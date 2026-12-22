import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { entityKey } from "./lib/activity/entry.ts";
import { logActivity } from "./lib/activity/log.ts";
import { OPINION_TV_MS } from "./lib/chat/constants.ts";
import { keptMessages } from "./lib/chat/opinionDraft.ts";
import {
	type StoredPayload,
	suggestionLabel,
	suggestionStatus,
	suggestionSummary,
} from "./lib/chat/suggestion.ts";
import { insertEvent } from "./lib/events/insertEvent.ts";
import { can } from "./lib/functions.ts";
import { getOrRefuse, refuse, unwrap } from "./lib/result.ts";
import { refuseIfTvFull, removeChatFromTv } from "./lib/tv/chatSlideSource.ts";
import { checkLength, DESCRIPTION_MAX, NAME_MAX } from "./lib/validate.ts";

const LIST_CAP = 500;

async function pendingRow(
	context: MutationCtx,
	id: Id<"chatSuggestions">
): Promise<Doc<"chatSuggestions">> {
	const row = await getOrRefuse(context.db, id, {
		type: "SuggestionNotFound",
	});
	if (row.status !== "pending") refuse({ type: "SuggestionAlreadyDecided" });
	return row;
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
	close: {
		decidedBy: Id<"people">;
		id: Id<"chatSuggestions">;
		row: Doc<"chatSuggestions">;
		status: "rejected" | "done";
	}
): Promise<null> {
	const { decidedBy, id, row, status } = close;
	await context.db.patch(id, { status, decidedAt: Date.now(), decidedBy });
	const shared = {
		actorId: decidedBy,
		entity: entityKey("chatSuggestions", id),
		label: suggestionLabel(row),
		details: { type: "chat" as const, suggestionKind: row.kind },
	};
	await (status === "rejected"
		? logActivity(context, { ...shared, kind: "chatSuggestion.rejected" })
		: logActivity(context, { ...shared, kind: "chatSuggestion.done" }));
	return null;
}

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
			"Approve a pending event suggestion and create the event from it.",
		whenToUse:
			"Use when the board agrees that an event proposed in chat goes on the calendar. J floor creates it and schedules reminders to every community member once a board member approves.",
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
		},
		handler: async (context, { id, ...event }): Promise<Id<"events">> => {
			const decidedBy = context.viewer._id;
			const row = await pendingRow(context, id);
			if (row.payload.kind !== "event")
				refuse({ type: "SuggestionWrongKind" });
			if (
				event.startsAtLocal.trim() === "" ||
				event.endsAtLocal.trim() === ""
			)
				refuse({ type: "SuggestionTimesMissing" });
			const eventId = await insertEvent(context, {
				...event,
				createdBy: decidedBy,
			});
			await context.db.patch(id, {
				status: "approved",
				decidedAt: Date.now(),
				decidedBy,
				eventId,
				citedMessages: [],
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

export const approve = can("manage")
	.the("Applications")
	.viaCli({
		command: "suggestions.approve",
		entity: "suggestion",
		done: "approved",
		action: "approve",
		target: "id",
		describe:
			"Approve a pending congratulations or opinion suggestion, with the wording the board chose. Approving an opinion puts a slide on the TV for four weeks, and keeps only the messages the slide shows.",
		whenToUse:
			"Use when the board okays a congratulations message or an opinion taken from chat. An approved opinion's slide shows on the TV for four weeks; its messages not on the slide are deleted from the record. Read the opinion with suggestions list first and pass each message to keep, by messageId, with its exact words. For an event, use suggestions approve-event.",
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
		handler: async (context, { id, congrats, opinion }): Promise<null> => {
			const decidedBy = context.viewer._id;
			const row = await pendingRow(context, id);
			const decided = {
				status: "approved" as const,
				decidedAt: Date.now(),
				decidedBy,
			};
			if (row.payload.kind === "congrats" && congrats) {
				unwrap(checkLength(congrats.founderName, NAME_MAX));
				unwrap(checkLength(congrats.quote, DESCRIPTION_MAX));
				unwrap(checkLength(congrats.ask, DESCRIPTION_MAX));
				const { founderName, founderId, quote, ask } = congrats;
				// Someone erased while the sheet was open keeps only the name.
				const founder = founderId
					? await context.db.get(founderId)
					: null;
				const payload: StoredPayload = {
					kind: "congrats",
					congrats: {
						milestoneType: row.payload.congrats.milestoneType,
						founderName,
						...(founder ? { founderId: founder._id } : {}),
						quote,
						...(ask ? { ask } : {}),
					},
				};
				await context.db.patch(id, { ...decided, payload });
				await logApproved(context, id, decidedBy, payload);
				return null;
			}
			if (row.payload.kind === "opinion" && opinion) {
				unwrap(checkLength(opinion.title, NAME_MAX));
				const kept = keptMessages(row.citedMessages, opinion);
				if (kept.isErr()) refuse(kept.error);
				await refuseIfTvFull(context, id, {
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
					tvUntil: decided.decidedAt + OPINION_TV_MS,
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
		handler: async (context, { id }): Promise<null> => {
			const row = await pendingRow(context, id);
			return closeSuggestion(context, {
				decidedBy: context.viewer._id,
				id,
				row,
				status: "rejected",
			});
		},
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
		handler: async (context, { id }): Promise<null> => {
			const row = await pendingRow(context, id);
			if (
				row.payload.kind !== "event" ||
				row.payload.event.eventKind === "new"
			)
				refuse({ type: "SuggestionWrongKind" });
			return closeSuggestion(context, {
				decidedBy: context.viewer._id,
				id,
				row,
				status: "done",
			});
		},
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
			if (row.status !== "approved" || row.kind === "event")
				refuse({ type: "SuggestionWrongKind" });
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
