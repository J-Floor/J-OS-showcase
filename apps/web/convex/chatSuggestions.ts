import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { suggestionStatus } from "./lib/chat/suggestion.ts";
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

export const list = can("view")
	.the("Applications")
	.query({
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
	.query({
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
	.mutation({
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
			return eventId;
		},
	});

export const approve = can("manage")
	.the("Applications")
	.mutation({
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
				await context.db.patch(id, {
					...decided,
					payload: {
						kind: "congrats",
						congrats: {
							milestoneType: row.payload.congrats.milestoneType,
							founderName,
							quote,
							...(ask ? { ask } : {}),
						},
					},
				});
				return null;
			}
			if (row.payload.kind === "opinion" && opinion) {
				unwrap(checkLength(opinion.title, NAME_MAX));
				await context.db.patch(id, {
					...decided,
					payload: { kind: "opinion", opinion },
				});
				return null;
			}
			return refuse({ type: "SuggestionWrongKind" });
		},
	});

export const reject = can("manage")
	.the("Applications")
	.mutation({
		args: { id: v.id("chatSuggestions") },
		handler: async (context, { id }): Promise<null> => {
			const decidedBy = context.viewer._id;
			await pendingRow(context, id);
			await context.db.patch(id, {
				status: "rejected",
				decidedAt: Date.now(),
				decidedBy,
			});
			return null;
		},
	});

export const markDone = can("manage")
	.the("Applications")
	.mutation({
		args: { id: v.id("chatSuggestions") },
		handler: async (context, { id }): Promise<null> => {
			const decidedBy = context.viewer._id;
			const row = await pendingRow(context, id);
			if (
				row.payload.kind !== "event" ||
				row.payload.event.eventKind === "new"
			)
				refuse({ type: "SuggestionWrongKind" });
			await context.db.patch(id, {
				status: "done",
				decidedAt: Date.now(),
				decidedBy,
			});
			return null;
		},
	});

export const remove = can("manage")
	.the("Applications")
	.mutation({
		args: { id: v.id("chatSuggestions") },
		handler: async (context, { id }): Promise<null> => {
			const row = await getOrRefuse(context.db, id, {
				type: "SuggestionNotFound",
			});
			if (row.status !== "approved" || row.kind === "event")
				refuse({ type: "SuggestionWrongKind" });
			await context.db.delete(id);
			return null;
		},
	});
