import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/** The stored verdict for one URL, if there is one. */
export function verdictFor(
	database: QueryCtx["db"],
	url: string
): Promise<Doc<"linkVerdicts"> | null> {
	return database
		.query("linkVerdicts")
		.withIndex("by_url", (range) => range.eq("url", url))
		.first();
}
