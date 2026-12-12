import { v } from "convex/values";

import { clearable } from "./validate.ts";

/** Rows per page of a paged migration. */
export const MIGRATION_PAGE_SIZE = 100;

/** Arguments of a paged migration: where the last page ended, and whether
 *  to only report. One cursor page per transaction; a real run schedules the
 *  next page, so one CLI call walks the table. A dry run writes and schedules
 *  nothing and reports one page: pass its `continueCursor` back as `cursor`
 *  until `isDone` (Convex allows one paginated query per transaction, so a
 *  dry run cannot total every page itself). */
export const PAGED_MIGRATION_ARGS = {
	cursor: clearable(v.string()),
	dryRun: v.optional(v.boolean()),
};
