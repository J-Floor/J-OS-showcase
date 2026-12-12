import type { FunctionReference } from "convex/server";

import { internal } from "./_generated/api";
import { type MutationCtx } from "./_generated/server";
import { type ActivityKind, kindsOf } from "./lib/activity/kinds.ts";
import { logActivity } from "./lib/activity/log.ts";
import { DAY_MS, NINETY_DAYS } from "./lib/constants.ts";
import { internalMutation } from "./lib/functions.ts";

const DAYS_PER_YEAR = 365;
export const TWELVE_MONTHS = DAYS_PER_YEAR * DAY_MS;
export const RETENTION_BATCH = 500;

const DOOR_KINDS = kindsOf("access").filter((kind) => kind.startsWith("door."));
const WIFI_KINDS: ActivityKind[] = ["person.wifi_open"];

/** The kind of the count rows this file writes. They are deleted by the
 *  system purge but never counted, so a purge does not log its own deletions. */
const RETENTION_KIND = "system.retention";

/**
 * Delete up to `kinds` rows of the activity log older than `cutoff`, one kind
 * at a time on `by_kind_and_at`. `already` rows of this run's batch were
 * deleted before this call (the old table, until its cleanup PR), so the
 * batch is shared. Reschedules `again` when the batch came back full. Logs one
 * count row of the activity-log rows deleted (old-table rows are not counted),
 * skipping `system.retention` rows, and nothing when none were counted.
 */
async function purgeClass(
	context: MutationCtx,
	{
		kinds,
		cutoff,
		again,
		label,
		already,
	}: {
		kinds: ActivityKind[];
		cutoff: number;
		again: FunctionReference<"mutation", "internal">;
		label: string;
		already: number;
	}
): Promise<{ deleted: number }> {
	let deleted = 0;
	let counted = 0;
	for (const kind of kinds) {
		if (already + deleted === RETENTION_BATCH) break;
		const rows = await context.db
			.query("activityLog")
			.withIndex("by_kind_and_at", (range) =>
				range.eq("kind", kind).lt("at", cutoff)
			)
			.take(RETENTION_BATCH - already - deleted);
		for (const row of rows) await context.db.delete(row._id);
		deleted += rows.length;
		if (kind !== RETENTION_KIND) counted += rows.length;
	}
	if (already + deleted === RETENTION_BATCH)
		await context.scheduler.runAfter(0, again, {});
	if (counted > 0)
		await logActivity(context, {
			kind: RETENTION_KIND,
			system: true,
			label,
			details: { type: "count", count: counted },
		});
	return { deleted };
}

/**
 * Delete door log rows older than 12 months, RETENTION_BATCH per run,
 * rescheduling itself while a batch comes back full. Deleting shrinks the
 * index range, so each `.take()` reads new rows. Also deletes the old
 * `doorLog` rows until the cleanup PR removes that table.
 */
export const purgeDoorLog = internalMutation({
	args: {},
	handler: async (context): Promise<{ deleted: number }> => {
		const cutoff = Date.now() - TWELVE_MONTHS;
		const legacy = await context.db
			.query("doorLog")
			.withIndex("by_at", (range) => range.lt("at", cutoff))
			.take(RETENTION_BATCH);
		for (const row of legacy) await context.db.delete(row._id);
		const { deleted } = await purgeClass(context, {
			kinds: DOOR_KINDS,
			cutoff,
			again: internal.accessLogRetention.purgeDoorLog,
			label: "Door log",
			already: legacy.length,
		});
		return { deleted: legacy.length + deleted };
	},
});

/** Same for the Wi-Fi-dialog-open audit events; other kinds are kept. Also
 *  deletes the old `personEvents` wifi rows until the cleanup PR. */
export const purgeWifiEvents = internalMutation({
	args: {},
	handler: async (context): Promise<{ deleted: number }> => {
		const cutoff = Date.now() - TWELVE_MONTHS;
		const legacy = await context.db
			.query("personEvents")
			.withIndex("by_kind_and_at", (range) =>
				range.eq("kind", "wifi").lt("at", cutoff)
			)
			.take(RETENTION_BATCH);
		for (const row of legacy) await context.db.delete(row._id);
		const { deleted } = await purgeClass(context, {
			kinds: WIFI_KINDS,
			cutoff,
			again: internal.accessLogRetention.purgeWifiEvents,
			label: "Wi-Fi opens",
			already: legacy.length,
		});
		return { deleted: legacy.length + deleted };
	},
});

/** System log entries (suggestions, prospect purges, retention counts) older
 *  than 90 days, RETENTION_BATCH per run. */
export const purgeSystemEvents = internalMutation({
	args: {},
	handler: async (context): Promise<{ deleted: number }> =>
		purgeClass(context, {
			kinds: kindsOf("system"),
			cutoff: Date.now() - NINETY_DAYS,
			again: internal.accessLogRetention.purgeSystemEvents,
			label: "System log",
			already: 0,
		}),
});
