import { expect, it } from "vitest";

import { origins } from "./cities.ts";
import { LIFE_MS, linkAt, presenceAt, SLOTS } from "./links.ts";

it("keeps every slot inside its life and on a real origin", () => {
	for (let slot = 0; slot < SLOTS; slot++)
		for (let time = 0; time < LIFE_MS * 6; time += 137) {
			const { origin, phase } = linkAt(slot, time);
			expect(phase).toBeGreaterThanOrEqual(0);
			expect(phase).toBeLessThan(1);
			expect(origins[origin]).toBeDefined();
		}
});

it("picks a new place each life and always the same for the same moment", () => {
	const seen = new Set<number>();
	for (let round = 0; round < 40; round++)
		seen.add(linkAt(0, round * LIFE_MS + 1).origin);
	expect(seen.size).toBeGreaterThan(8);
	expect(linkAt(2, 12_345)).toEqual(linkAt(2, 12_345));
});

it("reaches every continent we name", () => {
	const names = new Set(origins.map((origin) => origin.name));
	for (const name of [
		"São Paulo",
		"Cape Town",
		"Sydney",
		"Shenzhen",
		"New York",
		"San Francisco",
	])
		expect(names.has(name)).toBe(true);
});

it("shows an origin's mark only while a connection from it lives", () => {
	const count = 17;
	for (let origin = 0; origin < count; origin++)
		for (let time = 0; time < LIFE_MS * 4; time += 211) {
			const isLive = Array.from(
				{ length: SLOTS },
				(_unused, slot) => linkAt(slot, time, count).origin
			).includes(origin);
			const presence = presenceAt(origin, time, count);
			expect(presence).toBeGreaterThanOrEqual(0);
			expect(presence).toBeLessThanOrEqual(1);
			if (!isLive) expect(presence).toBe(0);
		}
});

it("fades a mark in at the start of a life and out at its end", () => {
	// Slot 0 starts a life at time 0 (its first round), so its origin is linkAt(0, 0).
	const { origin } = linkAt(0, 0, 17);
	expect(presenceAt(origin, 0, 17)).toBe(0);
	expect(presenceAt(origin, LIFE_MS * 0.5, 17)).toBe(1);
	expect(presenceAt(origin, LIFE_MS * 0.999, 17)).toBeLessThan(0.05);
});
