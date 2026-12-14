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
	.viaCli({
		command: "notifications.prefs",
		entity: "notification preference",
		done: "shown",
		action: "show",
		target: "none",
		row: { label: "label", facts: ["push", "email"] },
		describe:
			"The caller's notification switches: one row per alert category they can receive, with push and email on or off.",
		whenToUse:
			"Use when the board member asks which alerts they get and whether each comes by push or email.",
		next: ["notifications.set-pref"],
	})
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
	.viaCli({
		command: "notifications.set-pref",
		entity: "notification preference",
		done: "updated",
		action: "update",
		target: "none",
		describe:
			"Turn one alert category's push or email delivery on or off for the caller.",
		whenToUse:
			"Use when the board member asks to start or stop getting one kind of alert by push or email. It changes only the caller's own alerts.",
		approval: [],
		next: ["notifications.prefs"],
	})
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
