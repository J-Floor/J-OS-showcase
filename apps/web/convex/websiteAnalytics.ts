// The public site's traffic for the board's Website page: one cached summary
// per range, fetched from the web analytics provider on demand.
//
// Cached and guarded because the provider's budget is small and shared: every
// board member reads the same snapshot, and a range is fetched at most once
// per REFRESH_GUARD_MS however often anyone presses refresh. The guard is a
// claim written in one transaction, so concurrent refreshes cannot all pass it.
//
// No "use node": the provider is a pure fetch client.
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { definedFields, type DocPatch } from "./lib/docPatch.ts";
import { can, internalMutation } from "./lib/functions.ts";
import {
	refreshOpensAt,
	webAnalyticsErrorKindValidator,
	webAnalyticsRangeValidator,
	webAnalyticsSummaryValidator,
	type WebAnalyticsErrorKind,
	type WebAnalyticsRange,
} from "./lib/webAnalytics.ts";
import {
	webAnalyticsConfigured,
	webAnalyticsProvider,
} from "./lib/webAnalyticsEnv.ts";

type SnapshotDoc = Doc<"websiteAnalyticsSnapshots">;
type StoredSnapshot = Pick<
	SnapshotDoc,
	"fetchedAt" | "summary" | "lastError" | "attemptedAt"
>;

export type SnapshotView = {
	/** The range this view answers, so a page can tell it from a stale one. */
	days: WebAnalyticsRange;
	configured: boolean;
	snapshot: StoredSnapshot | null;
};

export type RefreshOutcome =
	| { kind: "refreshed" }
	| { kind: "skipped" }
	| { kind: "notConfigured" }
	| { kind: "failed"; error: WebAnalyticsErrorKind };

function stored(row: SnapshotDoc | null): StoredSnapshot | null {
	if (!row) return null;
	return {
		...(row.fetchedAt !== undefined && { fetchedAt: row.fetchedAt }),
		...(row.summary !== undefined && { summary: row.summary }),
		...(row.lastError !== undefined && { lastError: row.lastError }),
		...(row.attemptedAt !== undefined && { attemptedAt: row.attemptedAt }),
	};
}

function snapshotRow(
	database: QueryCtx["db"],
	days: WebAnalyticsRange
): Promise<SnapshotDoc | null> {
	return database
		.query("websiteAnalyticsSnapshots")
		.withIndex("by_days", (range) => range.eq("days", days))
		.unique();
}

/** Patches the range's row with `fields`, creating it when there is none. */
async function upsertSnapshot(
	context: MutationCtx,
	days: WebAnalyticsRange,
	fields: DocPatch<Omit<SnapshotDoc, "_id" | "_creationTime" | "days">>
): Promise<void> {
	const row = await snapshotRow(context.db, days);
	await (row
		? context.db.patch(row._id, fields)
		: context.db.insert("websiteAnalyticsSnapshots", {
				days,
				...definedFields(fields),
			}));
}

export const snapshot = can("view")
	.the("Analytics")
	.viaCli({
		command: "analytics.website-snapshot",
		entity: "website analytics",
		done: "taken",
		action: "take",
		target: "none",
		describe:
			"Public website traffic figures for a chosen period, from the last refresh.",
		whenToUse:
			"Use when the board asks how the public website is doing over a period. For the app's own page views, use analytics views-summary.",
		next: ["analytics.website-refresh"],
	})
	.asQuery({
		args: { days: webAnalyticsRangeValidator },
		handler: async (context, { days }): Promise<SnapshotView> => {
			return {
				days,
				configured: webAnalyticsConfigured(),
				snapshot: stored(await snapshotRow(context.db, days)),
			};
		},
	});

/** Takes the range's refresh slot: false when one was taken within the guard
 *  window, otherwise records this attempt and returns true. */
export const claimRefresh = internalMutation({
	args: { days: webAnalyticsRangeValidator, now: v.number() },
	handler: async (context, { days, now }): Promise<boolean> => {
		const row = await snapshotRow(context.db, days);
		if (now < refreshOpensAt(row)) return false;
		await upsertSnapshot(context, days, { attemptedAt: now });
		return true;
	},
});

export const recordSuccess = internalMutation({
	args: {
		days: webAnalyticsRangeValidator,
		summary: webAnalyticsSummaryValidator,
		fetchedAt: v.number(),
	},
	handler: async (context, { days, summary, fetchedAt }): Promise<void> => {
		await upsertSnapshot(context, days, {
			summary,
			fetchedAt,
			lastError: undefined,
		});
	},
});

export const recordFailure = internalMutation({
	args: {
		days: webAnalyticsRangeValidator,
		kind: webAnalyticsErrorKindValidator,
		at: v.number(),
	},
	handler: async (context, { days, kind, at }): Promise<void> => {
		await upsertSnapshot(context, days, { lastError: { at, kind } });
	},
});

export const refresh = can("view")
	.the("Analytics")
	.viaCli({
		command: "analytics.website-refresh",
		entity: "website analytics",
		done: "refreshed",
		action: "refresh",
		target: "none",
		describe: "Refresh the cached public website traffic figures.",
		whenToUse:
			"Use when the website traffic figures look stale and the board needs current numbers before deciding. Read them afterwards with analytics website-snapshot.",
		approval: [],
		next: ["analytics.website-snapshot"],
	})
	.asAction({
		args: { days: webAnalyticsRangeValidator },
		handler: async (context, { days }): Promise<RefreshOutcome> => {
			const provider = webAnalyticsProvider();
			if (!provider) return { kind: "notConfigured" };
			const now = Date.now();
			const isClaimed = await context.runMutation(
				internal.websiteAnalytics.claimRefresh,
				{ days, now }
			);
			if (!isClaimed) return { kind: "skipped" };
			const result = await provider.summary(days, now);
			if (result.isErr()) {
				await context.runMutation(
					internal.websiteAnalytics.recordFailure,
					{
						days,
						kind: result.error.kind,
						at: now,
					}
				);
				return { kind: "failed", error: result.error.kind };
			}
			await context.runMutation(internal.websiteAnalytics.recordSuccess, {
				days,
				summary: result.value,
				fetchedAt: now,
			});
			return { kind: "refreshed" };
		},
	});
