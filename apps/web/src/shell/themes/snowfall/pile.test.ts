import { describe, expect, it } from "vitest";

import {
	createPile,
	fill,
	heightAt,
	load,
	resizePile,
	setSliding,
	settle,
	shed,
} from "./pile.ts";

function seeded(seed: number): () => number {
	let state = seed;
	return () => {
		state = (state * 16807) % 2147483647;
		return state / 2147483647;
	};
}

function mean(heights: Float32Array): number {
	return heights.reduce((sum, height) => sum + height, 0) / heights.length;
}

describe("createPile", () => {
	it("starts empty and draws growth and breaksAt within their ranges", () => {
		const pile = createPile(300, 22, { random: seeded(7) });
		expect(mean(pile.heights)).toBe(0);
		expect(pile.growth).toBeGreaterThanOrEqual(0.7);
		expect(pile.growth).toBeLessThanOrEqual(1.3);
		expect(pile.breaksAt).toBeGreaterThanOrEqual(0.55);
		expect(pile.breaksAt).toBeLessThanOrEqual(0.9);
	});

	it("never breaks when slides is false", () => {
		expect(createPile(300, 22, { slides: false }).breaksAt).toBe(Infinity);
	});

	it("is flat up to the cap, apart from tapered ends, when slides is false", () => {
		const pile = createPile(300, 22, { slides: false });
		fill(pile);
		const middle = Array.from(
			pile.heights.slice(30, pile.heights.length - 30)
		);
		expect(middle.every((height) => Math.abs(height - 22) < 1e-4)).toBe(
			true
		);
		expect(pile.heights[0]).toBeLessThan(22);
	});

	it("varies from column to column when slides is true", () => {
		const pile = createPile(300, 22, { random: seeded(20) });
		fill(pile);
		const middle = new Set(
			Array.from(pile.heights.slice(30, pile.heights.length - 30))
		);
		expect(middle.size).toBeGreaterThan(1);
	});
});

describe("setSliding", () => {
	it("stops and starts a pile sliding, and keeps its snow", () => {
		const pile = createPile(300, 22, { random: seeded(7) });
		fill(pile);
		const snow = pile.heights.slice();
		setSliding(pile, false);
		expect(pile.breaksAt).toBe(Infinity);
		expect(pile.uneven).toBe(false);
		setSliding(pile, true, () => 0.5);
		expect(pile.breaksAt).toBeCloseTo(0.725);
		expect(pile.uneven).toBe(true);
		expect(pile.heights).toEqual(snow);
	});

	it("draws no new weight for a pile that already slides", () => {
		const pile = createPile(300, 22, { random: seeded(7) });
		const { breaksAt } = pile;
		setSliding(pile, true, () => 0);
		expect(pile.breaksAt).toBe(breaksAt);
	});
});

describe("settle", () => {
	it("grows the pile where snow lands", () => {
		const pile = createPile(300, 22, { random: seeded(1) });
		settle(pile, 150, 5);
		expect(mean(pile.heights)).toBeGreaterThan(0);
		expect(heightAt(pile, 150)).toBeGreaterThan(0);
	});

	it("never passes the cap after 10,000 settles, and tapers at both ends", () => {
		const random = seeded(2);
		const pile = createPile(300, 22, { random });
		for (let step = 0; step < 10000; step++) {
			settle(pile, random() * 300, 2 + random() * 6);
		}
		expect(Math.max(...pile.heights)).toBeLessThanOrEqual(22);
		const centre = pile.heights[Math.floor(pile.heights.length / 2)];
		expect(pile.heights[0]).toBeLessThan(centre);
		expect(pile.heights[pile.heights.length - 1]).toBeLessThan(centre);
	});

	it("leaves columns flat at 0 where nothing fell", () => {
		const pile = createPile(300, 22, { random: seeded(3) });
		settle(pile, 20, 5);
		expect(pile.heights[60]).toBe(0);
		expect(pile.heights[pile.heights.length - 1]).toBe(0);
	});

	it("multiplies what settles by growth", () => {
		const slow = createPile(300, 22, { random: seeded(4) });
		const fast = createPile(300, 22, { random: seeded(4) });
		slow.growth = 0.7;
		fast.growth = 1.3;
		settle(slow, 150, 5);
		settle(fast, 150, 5);
		expect(heightAt(fast, 150)).toBeGreaterThan(heightAt(slow, 150));
	});
});

describe("load", () => {
	it("is 0 when empty and 1 when full", () => {
		const pile = createPile(300, 22, { random: seeded(5) });
		expect(load(pile)).toBe(0);
		fill(pile);
		expect(load(pile)).toBeCloseTo(1, 5);
	});
});

describe("shed", () => {
	it("leaves 6% of each column and returns the lumps that fall", () => {
		const pile = createPile(300, 22, { random: seeded(6) });
		fill(pile);
		const before = Array.from(pile.heights);
		const fallen = shed(pile, 0.94);
		before.forEach((height, column) => {
			expect(pile.heights[column]).toBeCloseTo(height * 0.06, 3);
		});
		expect(fallen.length).toBeGreaterThan(0);
	});

	it("with share 0 changes nothing and returns no lumps", () => {
		const pile = createPile(300, 22, { random: seeded(8) });
		fill(pile);
		const before = Array.from(pile.heights);
		expect(shed(pile, 0)).toEqual([]);
		expect(Array.from(pile.heights)).toEqual(before);
	});

	it("reports the column's top before the shed, so a lump starts where the snow was lost", () => {
		const pile = createPile(300, 22, { random: seeded(21) });
		fill(pile);
		const column = 40;
		const top = pile.heights[column];
		const piece = shed(pile, 0.5).find(
			(fallen) => fallen.offset === column * 4
		);
		expect(piece?.top).toBeCloseTo(top, 3);
		expect(piece?.height).toBeCloseTo(top * 0.5, 3);
	});
});

describe("resizePile", () => {
	it("keeps the snow's load and its mean height, within 10%, when widened", () => {
		const pile = createPile(300, 22, { random: seeded(9) });
		fill(pile);
		const resized = resizePile(pile, 500);
		expect(resized.heights.length).toBeGreaterThan(pile.heights.length);
		expect(load(resized)).toBeCloseTo(load(pile), 4);
		const drift =
			Math.abs(mean(resized.heights) - mean(pile.heights)) /
			mean(pile.heights);
		expect(drift).toBeLessThan(0.1);
	});

	it("keeps the pile's growth, breaksAt and cap", () => {
		const pile = createPile(300, 22, { random: seeded(10) });
		const resized = resizePile(pile, 120);
		expect(resized.cap).toBe(22);
		expect(resized.growth).toBe(pile.growth);
		expect(resized.breaksAt).toBe(pile.breaksAt);
	});

	it("narrowing a full pile keeps every column under its ceiling and the load at most 1", () => {
		const pile = createPile(300, 22, { random: seeded(22) });
		fill(pile);
		const narrow = resizePile(pile, 100);
		const ceilings = {
			...narrow,
			heights: new Float32Array(narrow.heights),
		};
		fill(ceilings);
		narrow.heights.forEach((height, column) => {
			expect(height).toBeLessThanOrEqual(ceilings.heights[column]);
		});
		expect(load(narrow)).toBeLessThanOrEqual(1);
	});
});
