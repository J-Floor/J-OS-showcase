import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { entityKey } from "./lib/activity/entry.ts";
import { logActivity } from "./lib/activity/log.ts";
import {
	type StoredPayload,
	suggestionLabel,
	suggestionStatus,
} from "./lib/chat/suggestion.ts";
import { insertEvent } from "./lib/events/insertEvent.ts";
import { can } from "./lib/functions.ts";
import { getOrRefuse, refuse, unwrap } from "./lib/result.ts";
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
			return rows.order("desc").take(LIST_CAP);
		},
	});

export const listPendingEvents = can("view")
	.the("Applications")
	.asQuery({
		args: {},
		handler: async (context) => {
			return context.db
				.query("chatSuggestions")
				.withIndex("by_status_kind", (range) =>
					range.eq("status", "pending").eq("kind", "event")
				)
				.order("desc")
				.take(LIST_CAP);
		},
	});

export const approveEvent = can("manage")
	.the("Applications")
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

export const approve = can("manage")
	.the("Applications")
	.asMutation({
		args: {
			id: v.id("chatSuggestions"),
			congrats: v.optional(
				v.object({
					founderName: v.string(),
					quote: v.string(),
					ask: v.optional(v.string()),
				})
			),
			opinion: v.optional(v.object({ title: v.string() })),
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
				const { founderName, quote, ask } = congrats;
				const payload: StoredPayload = {
					kind: "congrats",
					congrats: {
						milestoneType: row.payload.congrats.milestoneType,
						founderName,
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
				const payload: StoredPayload = { kind: "opinion", opinion };
				await context.db.patch(id, { ...decided, payload });
				await logApproved(context, id, decidedBy, payload);
				return null;
			}
			return refuse({ type: "SuggestionWrongKind" });
		},
	});

export const reject = can("manage")
	.the("Applications")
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
	.asMutation({
		args: { id: v.id("chatSuggestions") },
		handler: async (context, { id }): Promise<null> => {
			const row = await getOrRefuse(context.db, id, {
				type: "SuggestionNotFound",
			});
			if (row.status !== "approved" || row.kind === "event")
				refuse({ type: "SuggestionWrongKind" });
			// Read before the delete, so the label survives it.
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
