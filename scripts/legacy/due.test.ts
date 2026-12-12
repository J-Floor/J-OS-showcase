import { describe, expect, test } from "bun:test";

import type { LegacyItem } from "../../apps/web/convex/legacy/registry.ts";
import { NO_BUILD } from "../../apps/web/convex/lib/builds.ts";
import type { LegacyStats } from "../../apps/web/convex/lib/legacyStats.ts";

import { type Due, dueItems } from "./due.ts";

const TODAY = "2026-12-20";
const OLD_BUILD = "2026-12-05T10:00Z.abcdef1";
const NEW_BUILD = "2026-12-15T10:00Z.abcdef1";

function dateItem(after: string): LegacyItem {
	return {
		name: "dated",
		what: "A date item.",
		since: "2026-12-01",
		exit: { kind: "date", after },
		files: [],
	};
}

function buildsItem(since: string): LegacyItem {
	return {
		name: "built",
		what: "A builds item.",
		since,
		exit: { kind: "builds", before: "2026-12-10T00:00Z" },
		files: [],
	};
}

const DATE_REASON = "its exit date has passed";
const QUIET_REASON = "at most 2 viewer-days on older builds over 7 days";
const CAP_REASON = "legacy for more than 30 days";

function quiet(viewers: number): Pick<Due, "rule" | "viewers" | "reason"> {
	return { rule: "quiet", viewers, reason: QUIET_REASON };
}

function cap(viewers: number): Pick<Due, "rule" | "viewers" | "reason"> {
	return { rule: "cap", viewers, reason: CAP_REASON };
}

function stats(
	firstDay: string | null,
	rows: LegacyStats["rows"] = []
): LegacyStats {
	return { today: TODAY, firstDay, rows };
}

describe("date items", () => {
	test.each([
		["before today", "2026-12-19", true],
		["on today", "2026-12-20", false],
		["after today", "2026-12-21", false],
	])("exit after %s", (_label, after, due) => {
		const item = dateItem(after);
		const expected: Due[] = due
			? [{ item, rule: "date", reason: DATE_REASON }]
			: [];
		expect(dueItems([item], stats(null), TODAY)).toEqual(expected);
	});
});

describe("builds items", () => {
	test.each([
		[
			"no data yet",
			{ since: "2026-12-01", firstDay: null, rows: [] },
			undefined,
		],
		[
			"six days of data is not quiet",
			{
				since: "2026-12-01",
				firstDay: "2026-12-14",
				rows: [{ day: "2026-12-19", build: OLD_BUILD, viewers: 2 }],
			},
			undefined,
		],
		[
			"seven days with two viewers is quiet",
			{
				since: "2026-12-01",
				firstDay: "2026-12-13",
				rows: [
					{ day: "2026-12-19", build: OLD_BUILD, viewers: 1 },
					{ day: "2026-12-18", build: NO_BUILD, viewers: 1 },
				],
			},
			quiet(2),
		],
		[
			"seven days with three viewers is not due",
			{
				since: "2026-12-01",
				firstDay: "2026-12-13",
				rows: [{ day: "2026-12-19", build: OLD_BUILD, viewers: 3 }],
			},
			undefined,
		],
		[
			"three viewers and since 31 days ago is capped",
			{
				since: "2026-11-19",
				firstDay: "2026-12-14",
				rows: [{ day: "2026-12-19", build: OLD_BUILD, viewers: 3 }],
			},
			cap(3),
		],
		[
			"since exactly 30 days ago is not due",
			{
				since: "2026-11-20",
				firstDay: "2026-12-14",
				rows: [{ day: "2026-12-19", build: OLD_BUILD, viewers: 3 }],
			},
			undefined,
		],
		[
			"a row from a newer build is not counted",
			{
				since: "2026-12-01",
				firstDay: "2026-12-13",
				rows: [{ day: "2026-12-19", build: NEW_BUILD, viewers: 5 }],
			},
			quiet(0),
		],
	])("%s", (_label, input, expected) => {
		const item = buildsItem(input.since);
		const current = stats(input.firstDay, input.rows);
		const result = dueItems([item], current, TODAY);
		const want: Due[] = expected ? [{ item, ...expected }] : [];
		expect(result).toEqual(want);
	});
});

describe("dueItems", () => {
	test("keeps the order of the items and drops the ones not due", () => {
		const first = dateItem("2026-12-19");
		const notDue = dateItem("2026-12-30");
		const last = buildsItem("2026-11-19");
		const result = dueItems(
			[first, notDue, last],
			stats("2026-12-14"),
			TODAY
		);
		expect(result).toEqual([
			{ item: first, rule: "date", reason: DATE_REASON },
			{ item: last, rule: "cap", viewers: 0, reason: CAP_REASON },
		]);
	});
});
