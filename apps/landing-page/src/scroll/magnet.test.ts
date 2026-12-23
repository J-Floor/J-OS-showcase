import { expect, it } from "vitest";

import { easeInOut, glideDuration, magnetStop } from "./magnet.ts";

const stops = [1000, 1800];

it.each([
	["far before the first stop", 0, undefined],
	["just before the first stop", 800, 1000],
	["just after the first stop", 1200, 1000],
	["exactly on a stop", 1000, undefined],
	["nearer the second stop", 1600, 1800],
	["midway, out of reach of both", 1400, undefined],
	["past the last stop", 2200, undefined],
])("%s", (_name, position, expected) => {
	expect(magnetStop(position, stops, 300)).toBe(expected);
});

it("does nothing without stops", () => {
	expect(magnetStop(10, [], 300)).toBeUndefined();
});

it.each([
	[0, 0],
	[0.25, 0.0625],
	[0.5, 0.5],
	[0.75, 0.9375],
	[1, 1],
])("eases %s of the way to %s", (progress, eased) => {
	expect(easeInOut(progress)).toBeCloseTo(eased);
});

it("glides longer for a longer pull, within limits", () => {
	expect(glideDuration(0, 1000)).toBe(450);
	expect(glideDuration(-500, 1000)).toBe(750);
	expect(glideDuration(5000, 1000)).toBe(1100);
});
