/**
 * Which legacy items are due for retirement today. A `date` item is due once
 * its day has passed. A `builds` item is due when few enough viewers still run
 * an older build for a week (`quiet`), or when it has been legacy for too long
 * (`cap`).
 */
import { readFileSync } from "node:fs";

import {
	LEGACY,
	type LegacyItem,
} from "../../apps/web/convex/legacy/registry.ts";
import { shiftDay } from "../../apps/web/convex/lib/appViews.ts";
import { isOlder } from "../../apps/web/convex/lib/builds.ts";
import type { LegacyStats } from "../../apps/web/convex/lib/legacyStats.ts";
import { attempt } from "../result.ts";

const QUIET_DAYS = 7;
const RETIRE_MAX_VIEWERS = 2;
const MAX_LEGACY_DAYS = 30;

export type Due = {
	item: LegacyItem;
	rule: "quiet" | "cap" | "date";
	viewers?: number;
	/** Why the rule fired, for the PR body. */
	reason: string;
};

function olderViewers(stats: LegacyStats, before: string): number {
	return stats.rows
		.filter((row) => isOlder(row.build, before))
		.reduce((sum, row) => sum + row.viewers, 0);
}

function dueOne(
	item: LegacyItem,
	stats: LegacyStats,
	today: string
): Due | null {
	if (item.exit.kind === "date")
		return item.exit.after < today
			? { item, rule: "date", reason: "its exit date has passed" }
			: null;
	const viewers = olderViewers(stats, item.exit.before);
	const quietSince = shiftDay(today, -QUIET_DAYS);
	if (
		stats.firstDay !== null &&
		stats.firstDay <= quietSince &&
		viewers <= RETIRE_MAX_VIEWERS
	)
		return {
			item,
			rule: "quiet",
			viewers,
			reason: `at most ${String(RETIRE_MAX_VIEWERS)} viewer-days on older builds over ${String(QUIET_DAYS)} days`,
		};
	if (shiftDay(item.since, MAX_LEGACY_DAYS) < today)
		return {
			item,
			rule: "cap",
			viewers,
			reason: `legacy for more than ${String(MAX_LEGACY_DAYS)} days`,
		};
	return null;
}

/** The items due today, in registry order. */
export function dueItems(
	items: LegacyItem[],
	stats: LegacyStats,
	today: string
): Due[] {
	return items.flatMap((item) => {
		const due = dueOne(item, stats, today);
		return due === null ? [] : [due];
	});
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	if (args.length === 0) {
		console.error("usage: bun scripts/legacy/due.ts <stats.json>");
		process.exit(2);
	}
	const [file] = args;
	const stats = attempt(
		() => JSON.parse(readFileSync(file, "utf8")) as LegacyStats
	);
	if (stats.isErr()) {
		console.error(stats.error.message);
		process.exit(1);
	}
	const due = dueItems(LEGACY, stats.value, stats.value.today);
	console.log(JSON.stringify(due, null, 2));
}
