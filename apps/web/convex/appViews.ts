/* oxlint-disable max-lines -- one cohesive analytics module: view counts, the nightly purge, snapshots and build counts share its salt and hits */
// Anonymous view counts. A view is counted once per person, per key, per
// day: the viewer is a salted hash, and the nightly job deletes the day's
// salt and hits, leaving only per-day counts per key. See
// docs/superpowers/specs/2026-11-26-app-view-analytics-design.md.
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, TableNames } from "./_generated/dataModel";
import {
	internalAction,
	internalQuery,
	type MutationCtx,
	type QueryCtx,
} from "./_generated/server";
import {
	BUILD_KEY_RANGE,
	bucketOf,
	buildSummary,
	buildViewKey,
	MAX_KEYS_PER_DAY,
	mergeToday,
	NO_VIEWS,
	parseViewKey,
	shiftDay,
	SHOWN_TOP,
	SNAPSHOT_TOP,
	VIEW_PAGES,
	viewSummaryValidator,
	type DailyRow,
	type LabelledView,
	type ParsedViewKey,
	type RankedView,
	type RoleBucket,
	type RoleCounts,
	type ShownViewSummary,
	type ViewKind,
} from "./lib/appViews.ts";
import {
	type ActiveBuild,
	BUILD_WINDOW_DAYS,
	type BuildRow,
	buildOrNone,
	DEV_BUILD,
	MAX_BUILDS_PER_DAY,
	MAX_BUILDS_PER_VIEWER_DAY,
	NO_BUILD,
} from "./lib/builds.ts";
import { can, internalMutation } from "./lib/functions.ts";
import type { JobResult } from "./lib/jobRun.ts";
import type { LegacyStats } from "./lib/legacyStats.ts";
import { rateLimiter } from "./lib/rateLimit.ts";
import { randomHex, sha256HexOfText } from "./lib/sha256.ts";
import { SITE_TIMEZONE, todayIn } from "./lib/time.ts";
import {
	WEB_ANALYTICS_RANGES,
	webAnalyticsRangeValidator,
} from "./lib/webAnalytics.ts";

const SALT_BYTES = 32;

function viewDay(now: number): string {
	return todayIn(SITE_TIMEZONE, now);
}

type LabelLookup = (
	context: QueryCtx,
	slug: string
) => Promise<string | undefined>;

/** A lookup that reads the document a slug names and labels it. */
function labelOf<Table extends TableNames>(
	table: Table,
	pick: (doc: Doc<Table>) => string
): LabelLookup {
	return async (context, slug) => {
		const id = context.db.normalizeId(table, slug);
		const doc = id ? await context.db.get(id) : null;
		return doc ? pick(doc) : undefined;
	};
}

/** How each entity kind turns a slug into its label, read when it is shown
 *  or counted; undefined once the entity is gone. */
const ENTITY_LABELS: Record<ViewKind, LabelLookup> = {
	person: labelOf(
		"people",
		(person) => `${person.firstName} ${person.lastName}`
	),
	event: labelOf("events", (event) => event.name),
	perk: labelOf("perks", (perk) => perk.title),
	request: async (context, slug) => {
		const id = context.db.normalizeId("perkRequests", slug);
		const request = id ? await context.db.get(id) : null;
		const perk = request ? await context.db.get(request.perkId) : null;
		return perk ? `${perk.title} request` : undefined;
	},
	task: labelOf("tasks", (task) => task.title),
	project: labelOf("projects", (project) => project.name),
	item: async (context, slug) => {
		const item = await context.db
			.query("items")
			.withIndex("by_assetTag", (range) => range.eq("assetTag", slug))
			.unique();
		return item?.assetTag;
	},
	type: labelOf("itemTypes", (type) => type.name),
	category: labelOf("itemCategories", (category) => category.name),
};

async function keyLabel(
	context: QueryCtx,
	parsed: ParsedViewKey
): Promise<string | undefined> {
	return parsed.type === "page"
		? VIEW_PAGES[parsed.moduleId]
		: ENTITY_LABELS[parsed.kind](context, parsed.slug);
}

/** Today's counts of a row, without its other fields. */
function countsOf({ members, board, guests }: RoleCounts): RoleCounts {
	return { members, board, guests };
}

function dailyRow(context: QueryCtx, day: string, key: string) {
	return context.db
		.query("viewDaily")
		.withIndex("by_day_key", (range) => range.eq("day", day).eq("key", key))
		.unique();
}

async function addOne(
	context: MutationCtx,
	view: { day: string; key: string },
	bucket: RoleBucket
) {
	const row = await dailyRow(context, view.day, view.key);
	await (row
		? context.db.patch(row._id, { [bucket]: row[bucket] + 1 })
		: context.db.insert("viewDaily", {
				...view,
				...NO_VIEWS,
				[bucket]: 1,
			}));
}

async function withinRateLimit(
	context: MutationCtx,
	person: Doc<"people">
): Promise<boolean> {
	const { ok } = await rateLimiter.limit(context, "viewRecord", {
		key: person._id,
	});
	return ok;
}

/** Whether `key` is already in today's hits for this viewer. */
function hitSeen(
	context: MutationCtx,
	day: string,
	viewerHash: string,
	key: string
) {
	return context.db
		.query("viewHits")
		.withIndex("by_day_viewer_key", (range) =>
			range.eq("day", day).eq("viewerHash", viewerHash).eq("key", key)
		)
		.unique();
}

function insertHit(
	context: MutationCtx,
	day: string,
	viewerHash: string,
	key: string
) {
	return context.db.insert("viewHits", { day, viewerHash, key });
}

/** How many builds this viewer has already counted today. */
function buildHitsToday(context: MutationCtx, day: string, viewerHash: string) {
	return context.db
		.query("viewHits")
		.withIndex("by_day_viewer_key", (range) =>
			range
				.eq("day", day)
				.eq("viewerHash", viewerHash)
				.gte("key", BUILD_KEY_RANGE.from)
				.lt("key", BUILD_KEY_RANGE.to)
		)
		.take(MAX_BUILDS_PER_VIEWER_DAY);
}

/** Counts a viewer once per build per day, up to MAX_BUILDS_PER_VIEWER_DAY
 *  dated builds a day. `none` and `dev` always count: the retirement relies
 *  on `none`, and one person may run several deploys in a day. Build hits share `viewHits` under a `build:` key, which no
 *  view key can take (`parseViewKey` rejects it). */
async function countBuild(
	context: MutationCtx,
	day: string,
	viewerHash: string,
	build: string
): Promise<void> {
	const key = buildViewKey(build);
	if (await hitSeen(context, day, viewerHash, key)) return;
	if (build !== NO_BUILD && build !== DEV_BUILD) {
		const counted = await buildHitsToday(context, day, viewerHash);
		if (counted.length >= MAX_BUILDS_PER_VIEWER_DAY) return;
	}
	await insertHit(context, day, viewerHash, key);
	const row = await context.db
		.query("buildDaily")
		.withIndex("by_day_build", (range) =>
			range.eq("day", day).eq("build", build)
		)
		.unique();
	await (row
		? context.db.patch(row._id, { viewers: row.viewers + 1 })
		: context.db.insert("buildDaily", { day, build, viewers: 1 }));
}

/** Counts one view of `key` by `person` today, and the person's build, unless
 *  the view is not countable: no salt yet, an unknown key, a missing entity,
 *  or rate-limited. The build counts with the view, once per person per day. */
async function countView(
	context: MutationCtx,
	person: Doc<"people">,
	view: { key: string; parsed: ParsedViewKey; build: string }
): Promise<void> {
	const { key } = view;
	const day = viewDay(Date.now());
	const salt = await context.db
		.query("viewSalts")
		.withIndex("by_day", (range) => range.eq("day", day))
		.unique();
	if (!salt) {
		// Mutations cannot make randomness: an action makes the salt, and
		// this view goes uncounted. The person's rate limit caps how many
		// salt jobs one caller can queue.
		if (await withinRateLimit(context, person))
			await context.scheduler.runAfter(
				0,
				internal.appViews.prepareSalts,
				{}
			);
		return;
	}
	const viewerHash = await sha256HexOfText(`${salt.salt}:${person._id}`);
	const seen = await hitSeen(context, day, viewerHash, key);
	// Only a key that names something is counted; its label is not stored.
	const isKnown =
		seen !== null || (await keyLabel(context, view.parsed)) !== undefined;
	if (!isKnown || !(await withinRateLimit(context, person))) return;
	if (!seen) {
		await insertHit(context, day, viewerHash, key);
		await addOne(context, { day, key }, bucketOf(person.tier));
	}
	await countBuild(context, day, viewerHash, view.build);
}

export const recordView = can("view")
	.the("App")
	.asMutation({
		args: { key: v.string(), build: v.optional(v.string()) },
		handler: async (context, { key, build }): Promise<null> => {
			// Unknown or oversized keys stop here, before the salt or any view read.
			const parsed = parseViewKey(key);
			if (parsed)
				await countView(context, context.viewer, {
					key,
					parsed,
					build: buildOrNone(build),
				});
			return null;
		},
	});

export const today = can("view")
	.the("Analytics")
	.viaCli({
		command: "analytics.views-today",
		entity: "view",
		done: "shown",
		action: "show",
		target: "none",
		describe: "Today's page-view counts for one app page, by role.",
		whenToUse:
			"Use when the board asks how many people viewed one app page today. For a period, use analytics views-summary.",
	})
	.asQuery({
		args: { key: v.string() },
		handler: async (context, { key }): Promise<RoleCounts> => {
			const row = await dailyRow(context, viewDay(Date.now()), key);
			return row ? countsOf(row) : NO_VIEWS;
		},
	});

export const ensureSalt = internalMutation({
	args: { day: v.string(), salt: v.string() },
	handler: async (context, { day, salt }): Promise<null> => {
		const existing = await context.db
			.query("viewSalts")
			.withIndex("by_day", (range) => range.eq("day", day))
			.unique();
		if (!existing) await context.db.insert("viewSalts", { day, salt });
		return null;
	},
});

/** Makes today's and tomorrow's salt when missing. Nightly, and on demand
 *  from a view that found none. */
export const prepareSalts = internalAction({
	args: {},
	handler: async (context): Promise<JobResult> => {
		const day = viewDay(Date.now());
		for (const each of [day, shiftDay(day, 1)])
			await context.runMutation(internal.appViews.ensureSalt, {
				day: each,
				salt: randomHex(SALT_BYTES),
			});
		return {};
	},
});

const PURGE_BATCH = 500;
const KEEP_DAYS = 365;
const LONGEST_RANGE = 90;

/** Deletes past days' hits and salts, counts older than KEEP_DAYS, and build
 *  counts older than LONGEST_RANGE. PURGE_BATCH rows per table per run;
 *  asks for another run while any batch was full.
 *  Deleting shrinks each range, so the next run reads fresh rows. */
export const purgeExpired = internalMutation({
	args: {},
	handler: async (context): Promise<JobResult> => {
		const day = viewDay(Date.now());
		const hits = await context.db
			.query("viewHits")
			.withIndex("by_day_viewer_key", (range) => range.lt("day", day))
			.take(PURGE_BATCH);
		const salts = await context.db
			.query("viewSalts")
			.withIndex("by_day", (range) => range.lt("day", day))
			.take(PURGE_BATCH);
		const old = await context.db
			.query("viewDaily")
			.withIndex("by_day_key", (range) =>
				range.lt("day", shiftDay(day, -KEEP_DAYS))
			)
			.take(PURGE_BATCH);
		const builds = await context.db
			.query("buildDaily")
			.withIndex("by_day_build", (range) =>
				range.lt("day", shiftDay(day, -LONGEST_RANGE))
			)
			.take(PURGE_BATCH);
		const expired = [...hits, ...salts, ...old, ...builds];
		for (const row of expired) await context.db.delete(row._id);
		const isAnyFull = [hits, salts, old, builds].some(
			(rows) => rows.length === PURGE_BATCH
		);
		return { count: expired.length, ...(isAnyFull && { next: {} }) };
	},
});

function dailyRowsOf(context: QueryCtx, day: string) {
	return context.db
		.query("viewDaily")
		.withIndex("by_day_key", (range) => range.eq("day", day))
		.take(MAX_KEYS_PER_DAY);
}

function toDailyRows(rows: Doc<"viewDaily">[]): DailyRow[] {
	return rows.map((row) => ({
		day: row.day,
		key: row.key,
		...countsOf(row),
	}));
}

export const dailyRows = internalQuery({
	args: { day: v.string() },
	handler: async (context, { day }): Promise<DailyRow[]> =>
		toDailyRows(await dailyRowsOf(context, day)),
});

export const writeSnapshot = internalMutation({
	args: {
		days: webAnalyticsRangeValidator,
		builtAt: v.number(),
		summary: viewSummaryValidator,
	},
	handler: async (context, { days, builtAt, summary }): Promise<null> => {
		const row = await context.db
			.query("viewSnapshots")
			.withIndex("by_days", (range) => range.eq("days", days))
			.unique();
		await (row
			? context.db.patch(row._id, { builtAt, summary })
			: context.db.insert("viewSnapshots", { days, builtAt, summary }));
		return null;
	},
});

/** Rebuilds the 7/30/90-day snapshots from past days' counts, one day per
 *  query so no transaction reads the whole range. */
export const rebuildSnapshots = internalAction({
	args: {},
	handler: async (context): Promise<JobResult> => {
		const now = Date.now();
		const day = viewDay(now);
		const yesterday = shiftDay(day, -1);
		const rows: DailyRow[] = [];
		for (let back = 1; back <= LONGEST_RANGE - 1; back++)
			rows.push(
				...(await context.runQuery(internal.appViews.dailyRows, {
					day: shiftDay(day, -back),
				}))
			);
		for (const days of WEB_ANALYTICS_RANGES)
			await context.runMutation(internal.appViews.writeSnapshot, {
				days,
				builtAt: now,
				summary: buildSummary(
					rows,
					shiftDay(day, -(days - 1)),
					yesterday,
					SNAPSHOT_TOP
				),
			});
		return {};
	},
});

const MAX_GAP_DAYS = 2;

/** The past days the snapshot misses: from the day it was built (or, with no
 *  snapshot, the most recent ones) up to yesterday, inside the range, newest
 *  MAX_GAP_DAYS only. */
function gapDays(
	snapshot: Doc<"viewSnapshots"> | null,
	day: string,
	from: string
): string[] {
	const start = snapshot ? viewDay(snapshot.builtAt) : from;
	const days: string[] = [];
	for (let back = 1; back <= MAX_GAP_DAYS; back++) {
		const gap = shiftDay(day, -back);
		if (gap >= start && gap >= from) days.push(gap);
	}
	return days;
}

/** The first SHOWN_TOP views whose key still names something, labelled.
 *  A deleted or erased entity drops out here, so no stored name outlives
 *  it. `views` is at most SNAPSHOT_TOP long, which bounds the reads. */
async function labelled(
	context: QueryCtx,
	views: RankedView[]
): Promise<LabelledView[]> {
	const shown: LabelledView[] = [];
	for (const view of views) {
		if (shown.length === SHOWN_TOP) break;
		const parsed = parseViewKey(view.key);
		const label = parsed && (await keyLabel(context, parsed));
		if (label !== undefined) shown.push({ ...view, label });
	}
	return shown;
}

/** The snapshot's past days plus today's counts, read live. Days between the
 *  snapshot's build and today (the nightly rebuild has not run, or failed)
 *  are read live too, newest MAX_GAP_DAYS at most. Ranks still keep counts
 *  of the day that drops out of `daily` in that gap; that is accepted. */
export const summary = can("view")
	.the("Analytics")
	.viaCli({
		command: "analytics.views-summary",
		entity: "view",
		done: "shown",
		action: "show",
		target: "none",
		describe:
			"Page-view counts and rankings for a chosen period, including today.",
		whenToUse:
			"Use when the board asks how many page views the app had over a period, or which pages drew the most. For one day, use analytics views-today; for the public website, use analytics website-snapshot.",
	})
	.asQuery({
		args: { days: webAnalyticsRangeValidator },
		handler: async (context, { days }) => {
			const day = viewDay(Date.now());
			const from = shiftDay(day, -(days - 1));
			const snapshot = await context.db
				.query("viewSnapshots")
				.withIndex("by_days", (range) => range.eq("days", days))
				.unique();
			const live: DailyRow[] = [];
			for (const each of [day, ...gapDays(snapshot, day, from)])
				live.push(...toDailyRows(await dailyRowsOf(context, each)));
			const merged = mergeToday({
				past: snapshot?.summary,
				today: live,
				from,
				todayDay: day,
				top: SNAPSHOT_TOP,
			});
			const shown: ShownViewSummary = {
				...merged,
				pages: await labelled(context, merged.pages),
				entities: await labelled(context, merged.entities),
			};
			return { days, builtAt: snapshot?.builtAt ?? null, summary: shown };
		},
	});

/** One day's build rows: the first MAX_BUILDS_PER_DAY in build order, plus
 *  `none` and `dev` read by name, so the cap never drops them. */
async function buildRowsOf(
	context: QueryCtx,
	day: string
): Promise<Doc<"buildDaily">[]> {
	const capped = await context.db
		.query("buildDaily")
		.withIndex("by_day_build", (range) => range.eq("day", day))
		.take(MAX_BUILDS_PER_DAY);
	const reserved = await Promise.all(
		[NO_BUILD, DEV_BUILD].map((build) =>
			context.db
				.query("buildDaily")
				.withIndex("by_day_build", (range) =>
					range.eq("day", day).eq("build", build)
				)
				.unique()
		)
	);
	const rows = new Map<string, Doc<"buildDaily">>();
	for (const row of [...capped, ...reserved])
		if (row) rows.set(row.build, row);
	return [...rows.values()];
}

/** The stats `GET /legacy/builds` serves, read in one transaction: `today`
 *  is the site's today, `rows` cover the BUILD_WINDOW_DAYS complete days
 *  before it, and `firstDay` is the earliest day counted (null before any). */
export const legacyStats = internalQuery({
	args: {},
	handler: async (context): Promise<LegacyStats> => {
		const today = viewDay(Date.now());
		const first = await context.db
			.query("buildDaily")
			.withIndex("by_day_build")
			.first();
		const rows: BuildRow[] = [];
		for (
			let day = shiftDay(today, -BUILD_WINDOW_DAYS);
			day < today;
			day = shiftDay(day, 1)
		) {
			const dayRows = await buildRowsOf(context, day);
			for (const row of dayRows)
				rows.push({
					day: row.day,
					build: row.build,
					viewers: row.viewers,
				});
		}
		return { today, firstDay: first?.day ?? null, rows };
	},
});

/** Newest build first, `dev` above every dated build, `none` last. */
function newestFirst(first: ActiveBuild, second: ActiveBuild): number {
	if (first.build === second.build) return 0;
	if (first.build === NO_BUILD) return 1;
	if (second.build === NO_BUILD) return -1;
	return first.build < second.build ? 1 : -1;
}

/** Builds seen in the last BUILD_WINDOW_DAYS days, today included, with the
 *  viewer-days each has summed over those days. */
export const activeBuilds = can("view")
	.the("Analytics")
	.asQuery({
		args: {},
		handler: async (context): Promise<ActiveBuild[]> => {
			const day = viewDay(Date.now());
			const viewerDays = new Map<string, number>();
			for (let back = 0; back < BUILD_WINDOW_DAYS; back++) {
				const dayRows = await buildRowsOf(
					context,
					shiftDay(day, -back)
				);
				for (const row of dayRows)
					viewerDays.set(
						row.build,
						(viewerDays.get(row.build) ?? 0) + row.viewers
					);
			}
			return [...viewerDays]
				.map(([build, total]) => ({ build, viewerDays: total }))
				.sort(newestFirst);
		},
	});
