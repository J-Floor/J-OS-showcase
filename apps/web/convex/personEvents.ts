import { v } from "convex/values";

import { historyFor } from "./history/historyFor.ts";
import type { HistoryEntry } from "./history/types.ts";
import { can } from "./lib/functions.ts";

/**
 * A person's history, newest first, with actor names resolved: their own
 * events, their app door actions and their perk requests (`historyFor`).
 * Board-only: it records suspensions, kicks and internal reasons, and is
 * never shown to the person themselves.
 */
export const listForPerson = can("view")
	.the("Members")
	.query({
		args: { personId: v.id("people") },
		handler: async (context, { personId }): Promise<HistoryEntry[]> => {
			return historyFor(context, { personId });
		},
	});
