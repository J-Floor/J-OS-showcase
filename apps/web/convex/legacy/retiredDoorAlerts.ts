import { v } from "convex/values";

import { internalMutation } from "../lib/functions.ts";

/** The alert keys that covered every lock at once, before each lock got its
 *  own. Nothing reads their rows any more. */
const RETIRED_KEYS = ["door-online", "door-unresponsive"];

/** One-off: deletes the rows of the retired door alert keys. */
export const clear = internalMutation({
	args: { dryRun: v.optional(v.boolean()) },
	handler: async (context, { dryRun }): Promise<{ deleted: string[] }> => {
		const deleted: string[] = [];
		for (const key of RETIRED_KEYS) {
			const row = await context.db
				.query("opsAlerts")
				.withIndex("by_key", (range) => range.eq("key", key))
				.unique();
			if (!row) continue;
			if (!dryRun) await context.db.delete(row._id);
			deleted.push(key);
		}
		return { deleted };
	},
});
