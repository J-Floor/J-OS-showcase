import { expect, it } from "vitest";

import { tierUp, tiersOf } from "./mapStage.ts";

it.each([
	[0, 0],
	[0.3, 0],
	[1, 1],
])(
	"has the tiers at %s of the way through the world scroll at %s",
	(world, expected) => {
		expect(tiersOf(world)).toBeCloseTo(expected);
	}
);

it("has every tier in before the world scroll ends", () => {
	expect(tiersOf(0.97)).toBeCloseTo(1);
	expect(tiersOf(0.5)).toBeGreaterThan(0);
	expect(tiersOf(0.5)).toBeLessThan(1);
});

it.each([
	[0.01, "sponsors"],
	[0.5, "sponsors"],
	[0.6, "event-partners"],
	[1, "event-partners"],
])("at %s of the way through the tiers, the %s are up", (tiers, expected) => {
	expect(tierUp(tiers)).toBe(expected);
});
