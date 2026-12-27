import { type MutationCtx } from "./_generated/server";
import { type ActivityKind, kindsOf } from "./lib/activity/kinds.ts";
import { DAY_MS, NINETY_DAYS } from "./lib/constants.ts";
import { internalMutation } from "./lib/functions.ts";
import type { JobResult } from "./lib/jobRun.ts";

const DAYS_PER_YEAR = 365;
export const TWELVE_MONTHS = DAYS_PER_YEAR * DAY_MS;
export const RETENTION_BATCH = 500;

const DOOR_KINDS = kindsOf("access").filter((kind) => kind.startsWith("door."));
const WIFI_KINDS: ActivityKind[] = ["person.wifi_open"];

/**
 * Delete up to `kinds` rows of the activity log older than `cutoff`, one kind
 * at a time on `by_kind_and_at`. `already` rows of this run's batch were
 * deleted before this call (the old table, until its cleanup PR), so the
 * batch is shared and they are in the count. Asks for another run when the
 * batch came back full.
 */
async function purgeClass(
	context: MutationCtx,
	{
		kinds,
		cutoff,
		already,
	}: { kinds: ActivityKind[]; cutoff: number; already: number }
): Promise<JobResult> {
	let count = already;
	for (const kind of kinds) {
		if (count === RETENTION_BATCH) break;
		const rows = await context.db
			.query("activityLog")
			.withIndex("by_kind_and_at", (range) =>
				range.eq("kind", kind).lt("at", cutoff)
			)
			.take(RETENTION_BATCH - count);
		for (const row of rows) await context.db.delete(row._id);
		count += rows.length;
	}
	return { count, ...(count === RETENTION_BATCH && { next: {} }) };
}

/**
 * Delete door log rows older than 12 months, RETENTION_BATCH per run,
 * asking for another run while a batch comes back full. Deleting shrinks the
 * index range, so each `.take()` reads new rows. Also deletes the old
 * `doorLog` rows until the cleanup PR removes that table.
 */
export const purgeDoorLog = internalMutation({
	args: {},
	handler: async (context): Promise<JobResult> => {
		const cutoff = Date.now() - TWELVE_MONTHS;
		const legacy = await context.db
			.query("doorLog")
			.withIndex("by_at", (range) => range.lt("at", cutoff))
			.take(RETENTION_BATCH);
		for (const row of legacy) await context.db.delete(row._id);
		return purgeClass(context, {
			kinds: DOOR_KINDS,
			cutoff,
			already: legacy.length,
		});
	},
});

/** Same for the Wi-Fi-dialog-open audit events; other kinds are kept. Also
 *  deletes the old `personEvents` wifi rows until the cleanup PR. */
export const purgeWifiEvents = internalMutation({
	args: {},
	handler: async (context): Promise<JobResult> => {
		const cutoff = Date.now() - TWELVE_MONTHS;
		const legacy = await context.db
			.query("personEvents")
			.withIndex("by_kind_and_at", (range) =>
				range.eq("kind", "wifi").lt("at", cutoff)
			)
			.take(RETENTION_BATCH);
		for (const row of legacy) await context.db.delete(row._id);
		return purgeClass(context, {
			kinds: WIFI_KINDS,
			cutoff,
			already: legacy.length,
		});
	},
});

/** System log entries (job runs) older
 *  than 90 days, RETENTION_BATCH per run. */
export const purgeSystemEvents = internalMutation({
	args: {},
	handler: async (context): Promise<JobResult> =>
		purgeClass(context, {
			kinds: kindsOf("system"),
			cutoff: Date.now() - NINETY_DAYS,
			already: 0,
		}),
});
