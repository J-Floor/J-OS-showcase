import { v } from "convex/values";

import { can } from "../lib/functions.ts";
import { refuse } from "../lib/result.ts";

import {
	CATEGORY_INFO,
	type Category,
	categoriesForTier,
	categoryValidator,
	type NotificationPrefs,
	prefFor,
} from "./categories.ts";

export type CategoryPrefRow = {
	category: Category;
	label: string;
	description: string;
	note?: string;
	pushOnly?: boolean;
	push: boolean;
	email: boolean;
};

/** The caller's switches, one row per category their tier can receive. */
export const mine = can("view")
	.the("Notifications")
	.asQuery({
		args: {},
		handler: (context): CategoryPrefRow[] => {
			return categoriesForTier(context.viewer.tier).map((category) => {
				const info = CATEGORY_INFO[category];
				return {
					category,
					label: info.label,
					description: info.description,
					...(info.note ? { note: info.note } : {}),
					...(info.pushOnly ? { pushOnly: true } : {}),
					...prefFor(context.viewer.notificationPrefs, category),
					...(info.pushOnly ? { email: false } : {}),
				};
			});
		},
	});

export const set = can("view")
	.the("Notifications")
	.asMutation({
		args: {
			category: categoryValidator,
			push: v.boolean(),
			email: v.boolean(),
		},
		handler: async (context, { category, push, email }): Promise<null> => {
			if (!categoriesForTier(context.viewer.tier).includes(category))
				refuse({ type: "Forbidden" });
			const notificationPrefs: NotificationPrefs = {
				...(context.viewer.notificationPrefs ?? {}),
			};
			notificationPrefs[category] = {
				push,
				email: CATEGORY_INFO[category].pushOnly ? false : email,
			};
			await context.db.patch(context.viewer._id, { notificationPrefs });
			return null;
		},
	});
