// One-off backfill: adds word suffixes to the `searchText` of every
// `activityLog` row that has it but lacks them (`withSuffixes` in
// `lib/activity/searchText.ts`). Rows with no search text are skipped. A human
// runs it via the CLI, dry, then for real, then dry again to confirm nothing is
// left.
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
//   bunx convex run backfillSearchSuffixes:backfillSearchSuffixes '{"dryRun":true,"cursor":null}' --prod   # repeat with continueCursor until isDone
//   bunx convex run backfillSearchSuffixes:backfillSearchSuffixes '{"dryRun":false,"cursor":null}' --prod  # schedules the rest; wait for the scheduled batches to finish
//   bunx convex run backfillSearchSuffixes:backfillSearchSuffixes '{"dryRun":true,"cursor":null}' --prod   # repeat until isDone; expect updated 0 on every page
import { internal } from "./_generated/api";
import {
	backfillArgs,
	backfillField,
	type BackfillReport,
} from "./lib/activity/backfillField.ts";
import { withSuffixes } from "./lib/activity/searchText.ts";
import { internalMutation } from "./lib/functions.ts";

export const backfillSearchSuffixes = internalMutation({
	args: backfillArgs,
	handler: (context, args): Promise<BackfillReport> =>
		backfillField(context, args, {
			lacks: (row) =>
				row.searchText !== undefined &&
				withSuffixes(row.searchText) !== row.searchText,
			patchOf: (_patchContext, row) => ({
				searchText: withSuffixes(row.searchText ?? ""),
			}),
			next: internal.backfillSearchSuffixes.backfillSearchSuffixes,
		}),
});
