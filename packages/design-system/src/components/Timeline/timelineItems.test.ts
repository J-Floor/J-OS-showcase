import { expect, test } from "vitest";

import { buildTimelineItems, type TimelineItem } from "./timelineItems.ts";

type Entry = { id: string; at: number };

/** Nine in the morning, on the Nth day of January 2026. */
function day(offset: number): number {
	return new Date(2026, 0, 10 + offset, 9).getTime();
}

/** Newest first: two entries on the newer day, one on the older. */
const entries: Entry[] = [
	{ id: "a", at: day(2) },
	{ id: "b", at: day(2) - 60_000 },
	{ id: "c", at: day(1) },
];

function dayKeyOf(items: TimelineItem<Entry>[], position: number): string {
	const line = items.at(position);
	if (line?.kind !== "day")
		throw new Error(`no day header at ${String(position)}`);
	return line.key;
}

test("a collapsed day emits its header with collapsed and count, and no entry lines", () => {
	const open = buildTimelineItems(entries, true);
	const newerKey = dayKeyOf(open, 0);
	const items = buildTimelineItems(entries, true, new Set([newerKey]));
	expect(items).toEqual([
		{
			kind: "day",
			key: newerKey,
			at: day(2),
			index: 0,
			count: 2,
			collapsed: true,
			isOpenEnded: false,
		},
		{
			kind: "day",
			key: dayKeyOf(open, 3),
			at: day(1),
			index: 1,
			count: 1,
			collapsed: false,
			isOpenEnded: false,
		},
		{ kind: "entry", entry: entries[2], index: 2 },
	]);
});

test("expanding a collapsed day again brings its rows back in order", () => {
	const open = buildTimelineItems(entries, true);
	const newerKey = dayKeyOf(open, 0);
	const collapsed = buildTimelineItems(entries, true, new Set([newerKey]));
	const expanded = buildTimelineItems(entries, true, new Set());
	expect(collapsed.length).toBeLessThan(expanded.length);
	expect(expanded).toEqual(open);
	expect(expanded.map((line) => line.index)).toEqual([0, 1, 2, 3, 4]);
});

test("every day header counts its entries, collapsed or not", () => {
	const items = buildTimelineItems(entries, true);
	const headers = items.filter((line) => line.kind === "day");
	expect(headers.map((header) => header.count)).toEqual([2, 1]);
	expect(headers.map((header) => header.collapsed)).toEqual([false, false]);
});

test("without grouping by day, a collapsed set changes nothing", () => {
	const items = buildTimelineItems(entries, false, new Set(["anything"]));
	expect(items.map((line) => line.kind)).toEqual(["entry", "entry", "entry"]);
});

test("the indices run in order over the lines that remain after collapsing", () => {
	const open = buildTimelineItems(entries, true);
	const items = buildTimelineItems(
		entries,
		true,
		new Set([dayKeyOf(open, 0)])
	);
	expect(items.map((line) => line.index)).toEqual([0, 1, 2]);
});

test("with more to load, only the oldest day may continue on the next page", () => {
	const items = buildTimelineItems(entries, true, new Set(), true);
	const days = items.filter((line) => line.kind === "day");
	expect(days.map((line) => line.isOpenEnded)).toEqual([false, true]);
});

test("without more to load, no day may continue", () => {
	const items = buildTimelineItems(entries, true, new Set(), false);
	const days = items.filter((line) => line.kind === "day");
	expect(days.map((line) => line.isOpenEnded)).toEqual([false, false]);
});
