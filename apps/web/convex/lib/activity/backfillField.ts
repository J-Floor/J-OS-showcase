import type { FunctionReference } from "convex/server";
import { v, type ObjectType } from "convex/values";

import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { clearable } from "../validate.ts";

/** Rows per call: a dry run reports one batch, a real run writes one. */
export const BACKFILL_BATCH = 200;

export type BackfillReport = {
	updated: number;
	isDone: boolean;
	continueCursor: string;
};

/** The arguments every activity backfill takes: a dry run flag and the page
 *  cursor. Each backfill's public function takes these as its `args`. */
export const backfillArgs = {
	dryRun: v.boolean(),
	cursor: clearable(v.string()),
};

export type BackfillArgs = ObjectType<typeof backfillArgs>;

type ActivityRow = Doc<"activityLog">;
type ActivityPatch = Partial<Omit<ActivityRow, "_id" | "_creationTime">>;

/** What one backfill writes: which rows lack its field, the patch for a row,
 *  and the backfill itself, which a real run schedules for the next batch. */
export type BackfillField = {
	lacks: (row: ActivityRow) => boolean;
	patchOf: (
		context: MutationCtx,
		row: ActivityRow
	) => ActivityPatch | Promise<ActivityPatch>;
	next: FunctionReference<"mutation", "internal", BackfillArgs>;
};

/** Pages the log, writes the field on each row that lacks it, and schedules
 *  the next batch. A dry run writes nothing and reports the rows it would
 *  update. */
export async function backfillField(
	context: MutationCtx,
	{ dryRun, cursor }: BackfillArgs,
	field: BackfillField
): Promise<BackfillReport> {
	const page = await context.db
		.query("activityLog")
		.withIndex("by_creation_time")
		.order("asc")
		.paginate({ cursor: cursor ?? null, numItems: BACKFILL_BATCH });
	let updated = 0;
	for (const row of page.page) {
		if (!field.lacks(row)) continue;
		updated += 1;
		if (dryRun) continue;
		await context.db.patch(row._id, await field.patchOf(context, row));
	}
	if (!dryRun && !page.isDone)
		await context.scheduler.runAfter(0, field.next, {
			dryRun: false,
			cursor: page.continueCursor,
		});
	return {
		updated,
		isDone: page.isDone,
		continueCursor: page.continueCursor,
	};
}
