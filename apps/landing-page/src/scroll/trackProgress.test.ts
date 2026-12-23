import { expect, it } from "vitest";

import { progressOf } from "./trackProgress.ts";

it.each([
	{ name: "before the track", top: 300, height: 3000, vh: 800, want: 0 },
	{ name: "at the start", top: 0, height: 3000, vh: 800, want: 0 },
	{ name: "halfway", top: -1100, height: 3000, vh: 800, want: 0.5 },
	{ name: "past the end", top: -5000, height: 3000, vh: 800, want: 1 },
	{
		name: "a track shorter than the screen",
		top: -10,
		height: 500,
		vh: 800,
		want: 0,
	},
])("$name", ({ top, height, vh, want }) => {
	expect(progressOf(top, height, vh)).toBe(want);
});

it.each([
	{ name: "the lead has not begun", top: 400, want: 0 },
	{ name: "the lead is under way", top: 200, want: 200 / 2800 },
	{ name: "the stage just pinned", top: 0, want: 400 / 2800 },
	{ name: "past the end", top: -2400, want: 1 },
])("with a half-screen lead, $name", ({ top, want }) => {
	expect(progressOf(top, 2400 + 800, 800, 0.5)).toBeCloseTo(want, 5);
});
