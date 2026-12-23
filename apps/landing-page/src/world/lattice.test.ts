import { expect, it } from "vitest";

import { dots, LEVELS, RINGS } from "./lattice.ts";

const EUROPE_DOTS = 8969;

it("keeps the Europe map's dots as the inner rings of the lattice", () => {
	let inside = 0;
	const all = dots();
	for (let level = 0; level < LEVELS; level++)
		for (let ring = 1; ring < RINGS; ring++)
			inside += all[level][ring].x.length;
	expect(inside).toBe(EUROPE_DOTS);
});

it("reaches far beyond Europe, with fewer dots in each coarser set", () => {
	const all = dots();
	function count(level: number) {
		return all[level].reduce((sum, ring) => sum + ring.x.length, 0);
	}
	expect(count(0) + count(1) + count(2)).toBeGreaterThan(50_000);
	expect(count(0)).toBeGreaterThan(count(1));
	expect(count(1)).toBeGreaterThan(count(2));
});
