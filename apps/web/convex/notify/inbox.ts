import { parseUrl } from "@j-os/result";
import { paginationOptsValidator, type PaginationResult } from "convex/server";
import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import {
	NINETY_DAYS,
	NOTIFICATIONS_PAGE_SIZE,
	UNREAD_COUNT_CAP,
} from "../lib/constants.ts";
import { can, internalMutation } from "../lib/functions.ts";
import { getOrRefuse, refuse } from "../lib/result.ts";

/**
 * Notification history: every notification a person is sent, kept in the
 * `notifications` table for 90 days and shown in the Notifications sheet.
 * (`convex/notifications.ts` is the transactional emails, hence the
 * different name.) Every public function reads or writes the caller's rows
 * only. Pagination mirrors the door log (`convex/doorLog.ts`): a fixed floor,
 * a live head above it, and older pages fetched once each below it.
 */

export const MARK_ALL_BATCH = 500;
export const PURGE_BATCH = 500;

export type InboxRow = {
	_id: Id<"notifications">;
	title: string;
	body: string;
	url: string;
	createdAt: number;
	read: boolean;
};

function toInboxRow(row: Doc<"notifications">): InboxRow {
	return {
		_id: row._id,
		title: row.title,
		body: row.body,
		url: row.url,
		createdAt: row.createdAt,
		read: row.readAt !== undefined,
	};
}

/**
 * The in-app path of a notification's absolute URL: what a history row
 * stores, so rows outlive a SITE_URL change and the client navigates to them
 * directly. A URL that does not parse lands on `/`.
 */
export function appPath(url: string): string {
	return parseUrl(url)
		.map((parsed) => `${parsed.pathname}${parsed.search}${parsed.hash}`)
		.unwrapOr("/");
}

const historyRow = v.object({
	personId: v.id("people"),
	title: v.string(),
	body: v.string(),
	url: v.string(),
});

/** One unread row per recipient of one notification, sharing one `createdAt`.
 *  Writes nothing when the perk request it is about was deleted meanwhile. */
export const record = internalMutation({
	args: {
		kind: v.string(),
		rows: v.array(historyRow),
		requestId: v.optional(v.id("perkRequests")),
	},
	handler: async (context, { kind, rows, requestId }): Promise<null> => {
		const isGone = requestId && !(await context.db.get(requestId));
		const createdAt = Date.now();
		const toWrite = isGone ? [] : rows;
		for (const row of toWrite) {
			await context.db.insert("notifications", {
				personId: row.personId,
				kind,
				title: row.title,
				body: row.body,
				url: row.url,
				createdAt,
			});
		}
		return null;
	},
});

/** The `createdAt` of the caller's NOTIFICATIONS_PAGE_SIZE-th newest row, or
 *  null when their history fits one page. */
export const firstPageFloor = can("view")
	.the("Notifications")
	.viaCli({
		command: "notifications.first-page-floor",
		entity: "notification",
		done: "listed",
		action: "list",
		target: "none",
		describe:
			"The creation time of the caller's oldest notification on the first page, or null when their history fits one page.",
		whenToUse:
			"Use when paging the caller's notifications from the newest end and the first page's cut-off is needed before notifications list-since or notifications list-before.",
		next: ["notifications.list-since", "notifications.list-before"],
	})
	.asQuery({
		args: {},
		handler: async (context): Promise<{ since: number | null }> => {
			const rows = await context.db
				.query("notifications")
				.withIndex("by_personId_and_createdAt", (range) =>
					range.eq("personId", context.viewer._id)
				)
				.order("desc")
				.take(NOTIFICATIONS_PAGE_SIZE + 1);
			const floor =
				rows.length > NOTIFICATIONS_PAGE_SIZE
					? rows[NOTIFICATIONS_PAGE_SIZE - 1]
					: undefined;
			return { since: floor ? floor.createdAt : null };
		},
	});

/** The caller's rows with `createdAt >= since` (all of them when null),
 *  newest first. The sheet's live head. */
export const listSince = can("view")
	.the("Notifications")
	.viaCli({
		command: "notifications.list-since",
		entity: "notification",
		done: "listed",
		action: "list",
		target: "none",
		row: { label: "title", facts: ["createdAt"] },
		describe:
			"The caller's notifications created since a given time, or all of them when none is given, newest first.",
		whenToUse:
			"Use when the board member asks what changed in J floor since they last looked, such as after a long time away or before a call.",
		next: ["notifications.mark-read", "notifications.mark-all-read"],
	})
	.asQuery({
		args: { since: v.union(v.number(), v.null()) },
		handler: async (context, { since }): Promise<InboxRow[]> => {
			const rows = await context.db
				.query("notifications")
				.withIndex("by_personId_and_createdAt", (range) =>
					since === null
						? range.eq("personId", context.viewer._id)
						: range
								.eq("personId", context.viewer._id)
								.gte("createdAt", since)
				)
				.order("desc")
				.collect();
			return rows.map((row) => toInboxRow(row));
		},
	});

/** One page of the caller's rows with `createdAt < before`, newest first. */
export const listBefore = can("view")
	.the("Notifications")
	.viaCli({
		command: "notifications.list-before",
		entity: "notification",
		done: "listed",
		action: "list",
		target: "none",
		row: { label: "title", facts: ["createdAt"] },
		describe:
			"One page of the caller's notifications older than a given time, newest first.",
		whenToUse:
			"Use when the caller wants notifications older than the first page shows, scrolling back through their alert history.",
	})
	.asQuery({
		args: { before: v.number(), paginationOpts: paginationOptsValidator },
		handler: async (
			context,
			{ before, paginationOpts }
		): Promise<PaginationResult<InboxRow>> => {
			const result = await context.db
				.query("notifications")
				.withIndex("by_personId_and_createdAt", (range) =>
					range
						.eq("personId", context.viewer._id)
						.lt("createdAt", before)
				)
				.order("desc")
				.paginate(paginationOpts);
			return {
				...result,
				page: result.page.map((row) => toInboxRow(row)),
			};
		},
	});

/** The caller's unread rows, read no further than one past the cap: the
 *  client shows `99+` above UNREAD_COUNT_CAP. */
export const unreadCount = can("view")
	.the("Notifications")
	.viaCli({
		command: "notifications.unread-count",
		entity: "notification",
		done: "counted",
		action: "count",
		target: "none",
		describe:
			"How many of the caller's notifications are unread, counted up to 99.",
		whenToUse:
			"Use when the board member asks whether anything is waiting for them in J floor, or how many alerts are unread.",
		next: ["notifications.list-since"],
	})
	.asQuery({
		args: {},
		handler: async (context): Promise<number> => {
			const rows = await context.db
				.query("notifications")
				.withIndex("by_personId_and_readAt", (range) =>
					range
						.eq("personId", context.viewer._id)
						.eq("readAt", undefined)
				)
				.take(UNREAD_COUNT_CAP + 1);
			return rows.length;
		},
	});

/** Mark one of the caller's rows read. An already-read row keeps its `readAt`. */
export const markRead = can("view")
	.the("Notifications")
	.viaCli({
		command: "notifications.mark-read",
		entity: "notification",
		done: "marked read",
		action: "mark read",
		target: "id",
		describe: "Mark one of the caller's notifications as read.",
		whenToUse:
			"Use when the caller has acted on one specific alert, such as a perk request outcome they have already seen, and it should stop counting as unread.",
		approval: [],
		next: ["notifications.unread-count"],
	})
	.asMutation({
		args: { id: v.id("notifications") },
		handler: async (context, { id }): Promise<null> => {
			const row = await getOrRefuse(context.db, id, {
				type: "NotificationNotFound",
			});
			if (row.personId !== context.viewer._id)
				refuse({ type: "Forbidden" });
			if (row.readAt === undefined)
				await context.db.patch(id, { readAt: Date.now() });
			return null;
		},
	});

/**
 * Patch one batch of a person's unread rows and, while batches come back
 * full, schedule the next. Patching `readAt` moves each row out of the
 * `readAt === undefined` index range, so the next `.take()` reads new rows.
 */
async function markBatchRead(
	context: MutationCtx,
	personId: Id<"people">
): Promise<void> {
	const rows = await context.db
		.query("notifications")
		.withIndex("by_personId_and_readAt", (range) =>
			range.eq("personId", personId).eq("readAt", undefined)
		)
		.take(MARK_ALL_BATCH);
	const readAt = Date.now();
	for (const row of rows) await context.db.patch(row._id, { readAt });
	if (rows.length === MARK_ALL_BATCH)
		await context.scheduler.runAfter(
			0,
			internal.notify.inbox.markAllReadFor,
			{
				personId,
			}
		);
}

export const markAllRead = can("view")
	.the("Notifications")
	.viaCli({
		command: "notifications.mark-all-read",
		entity: "notification",
		done: "marked read",
		action: "mark all read",
		target: "none",
		describe: "Mark all of the caller's unread notifications as read.",
		whenToUse:
			"Use when the board member says they have dealt with their alerts, by email, WhatsApp or a call, and wants the unread count cleared.",
		approval: [],
		next: ["notifications.unread-count"],
	})
	.asMutation({
		args: {},
		handler: async (context): Promise<null> => {
			await markBatchRead(context, context.viewer._id);
			return null;
		},
	});

/** The continuation `markAllRead` schedules while a batch comes back full. */
export const markAllReadFor = internalMutation({
	args: { personId: v.id("people") },
	handler: async (context, { personId }): Promise<null> => {
		await markBatchRead(context, personId);
		return null;
	},
});

/**
 * Delete history older than 90 days, PURGE_BATCH rows per run, rescheduling
 * itself while a batch comes back full (the shape of
 * `lifecycle.sweepExpiredWindows`). Deleting shrinks the index range, so each
 * `.take()` reads new rows.
 */
export const purgeExpired = internalMutation({
	args: {},
	handler: async (context): Promise<{ deleted: number }> => {
		const cutoff = Date.now() - NINETY_DAYS;
		const rows = await context.db
			.query("notifications")
			.withIndex("by_createdAt", (range) => range.lt("createdAt", cutoff))
			.take(PURGE_BATCH);
		for (const row of rows) await context.db.delete(row._id);
		if (rows.length === PURGE_BATCH)
			await context.scheduler.runAfter(
				0,
				internal.notify.inbox.purgeExpired,
				{}
			);
		return { deleted: rows.length };
	},
});
