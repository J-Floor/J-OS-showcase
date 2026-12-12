// One-off backfill: writes `searchText` on every `activityLog` row that lacks
// it (`lib/activity/searchText.ts`). Rows written since the writer learned the
// field already have it. A human runs it via the CLI, dry, then for real, then
// dry again to confirm nothing is left.
//
// A dry run pages the table and writes nothing: it reports how many rows the
// real run would update, one batch (BACKFILL_BATCH rows) per call, and repeats
// with the returned `continueCursor` until `isDone`.
//
// A real run writes one batch and, while `isDone` is false, schedules the next
// batch from its `continueCursor` (as `migrateLogs` does). One real call is
// therefore enough: the rest runs on the scheduler, batch by batch. Its report
// is for the batch it wrote, not the whole table.
//
//   bunx convex run backfillSearchText:backfillSearchText '{"dryRun":true,"cursor":null}' --prod   # repeat with continueCursor until isDone
//   bunx convex run backfillSearchText:backfillSearchText '{"dryRun":false,"cursor":null}' --prod  # schedules the rest; wait for the scheduled batches to finish
//   bunx convex run backfillSearchText:backfillSearchText '{"dryRun":true,"cursor":null}' --prod   # repeat until isDone; expect updated 0 on every page
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { searchTextFor } from "./lib/activity/searchText.ts";
import { internalMutation } from "./lib/functions.ts";
import { clearable } from "./lib/validate.ts";

export const BACKFILL_BATCH = 200;

export type BackfillReport = {
	updated: number;
	isDone: boolean;
	continueCursor: string;
};

export const backfillSearchText = internalMutation({
	args: {
		dryRun: v.boolean(),
		cursor: clearable(v.string()),
	},
	handler: async (context, { dryRun, cursor }): Promise<BackfillReport> => {
		const page = await context.db
			.query("activityLog")
			.withIndex("by_creation_time")
			.order("asc")
			.paginate({ cursor: cursor ?? null, numItems: BACKFILL_BATCH });
		let updated = 0;
		for (const row of page.page) {
			if (row.searchText !== undefined) continue;
			updated += 1;
			if (dryRun) continue;
			await context.db.patch(row._id, {
				searchText: await searchTextFor(context, row),
			});
		}
		if (!dryRun && !page.isDone)
			await context.scheduler.runAfter(
				0,
				internal.backfillSearchText.backfillSearchText,
				{ dryRun: false, cursor: page.continueCursor }
			);
		return {
			updated,
			isDone: page.isDone,
			continueCursor: page.continueCursor,
		};
	},
});
