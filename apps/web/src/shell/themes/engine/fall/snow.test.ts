import { describe, expect, it } from "vitest";

import { createDropField } from "./drops.ts";
import type { Ledge } from "./landing.ts";
import { createPile, fill, shed, type Pile } from "./pile.ts";
import { createSnowField } from "./snow.ts";

function seeded(seed: number): () => number {
	let state = seed;
	return () => {
		state = (state * 16807) % 2147483647;
		return state / 2147483647;
	};
}

function mean(values: number[]): number {
	return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function ledgeAt(
	id: number,
	x: number,
	y: number,
	width: number,
	pile: Pile
): Ledge {
	return { id, x, y, width, clipTop: 0, clipBottom: 600, pile };
}

const SIXTY_PER_SECOND = 1 / 60;

describe("snow field", () => {
	it("grows a ledge's pile, and it slides at least once within 120 seconds", () => {
		const random = seeded(11);
		const field = createSnowField(random);
		field.resize(800, 600);
		const pile = createPile(300, 22, { random });
		field.setLedges([ledgeAt(1, 250, 450, 300, pile)]);
		const means: number[] = [];
		for (let frame = 0; frame < 120 * 60; frame++) {
			field.step(SIXTY_PER_SECOND, frame * SIXTY_PER_SECOND);
			means.push(mean(Array.from(pile.heights)));
		}
		expect(means[20 * 60 - 1]).toBeGreaterThan(3);
		const slide = means.findIndex(
			(value, index) => index > 0 && value < means[index - 1] * 0.5
		);
		expect(slide).toBeGreaterThan(-1);
		expect(means[slide]).toBeLessThan(3);
		expect(means[means.length - 1]).toBeGreaterThan(means[slide]);
	});

	it("draws growth and breaksAt again when a pile slides", () => {
		const random = seeded(23);
		const field = createSnowField(random);
		field.resize(800, 600);
		const pile = createPile(300, 22, { random });
		field.setLedges([ledgeAt(1, 250, 450, 300, pile)]);
		const means: number[] = [];
		const growths: number[] = [];
		const breaks: number[] = [];
		for (let frame = 0; frame < 120 * 60; frame++) {
			field.step(SIXTY_PER_SECOND, frame * SIXTY_PER_SECOND);
			means.push(mean(Array.from(pile.heights)));
			growths.push(pile.growth);
			breaks.push(pile.breaksAt);
		}
		const slide = means.findIndex(
			(value, index) => index > 0 && value < means[index - 1] * 0.5
		);
		expect(slide).toBeGreaterThan(0);
		expect(growths[slide]).not.toBe(growths[slide - 1]);
		expect(breaks[slide]).not.toBe(breaks[slide - 1]);
		expect(growths[slide]).toBeGreaterThanOrEqual(0.7);
		expect(growths[slide]).toBeLessThanOrEqual(1.3);
		expect(breaks[slide]).toBeGreaterThanOrEqual(0.55);
		expect(breaks[slide]).toBeLessThanOrEqual(0.9);
	});

	it("does not slide ten equal ledges within the same 2 seconds", () => {
		const random = seeded(12);
		const field = createSnowField(random);
		field.resize(800, 600);
		const piles = Array.from({ length: 10 }, () =>
			createPile(60, 22, { random })
		);
		expect(new Set(piles.map((pile) => pile.breaksAt)).size).toBe(10);
		expect(new Set(piles.map((pile) => pile.growth)).size).toBe(10);
		field.setLedges(
			piles.map((pile, index) =>
				ledgeAt(index, 10 + index * 78, 450, 60, pile)
			)
		);
		const firstSlides: (number | null)[] = piles.map(() => null);
		const previous = piles.map(() => 0);
		for (let frame = 0; frame < 120 * 60; frame++) {
			field.step(SIXTY_PER_SECOND, frame * SIXTY_PER_SECOND);
			piles.forEach((pile, index) => {
				const now = mean(Array.from(pile.heights));
				const hasSlid =
					previous[index] > 0 && now < previous[index] * 0.5;
				if (hasSlid && firstSlides[index] === null)
					firstSlides[index] = frame / 60;
				previous[index] = now;
			});
		}
		const times = firstSlides.filter(
			(time): time is number => time !== null
		);
		expect(times.length).toBeGreaterThan(1);
		expect(Math.max(...times) - Math.min(...times)).toBeGreaterThan(2);
	});

	it("with slides off, a pile fills past 10 and never drops", () => {
		const random = seeded(13);
		const field = createSnowField(random);
		field.resize(800, 600);
		const pile = createPile(300, 22, { random, slides: false });
		field.setLedges([ledgeAt(1, 250, 450, 300, pile)]);
		let previous = 0;
		for (let frame = 0; frame < 120 * 60; frame++) {
			field.step(SIXTY_PER_SECOND, frame * SIXTY_PER_SECOND);
			const now = mean(Array.from(pile.heights));
			expect(now).toBeGreaterThanOrEqual(previous);
			previous = now;
		}
		expect(previous).toBeGreaterThan(10);
	});

	it("gives snow to a ledge directly under another only by letting flakes fall past the upper one", () => {
		const random = seeded(14);
		const field = createSnowField(random);
		field.resize(800, 600);
		// The upper ledge is much wider than the lower one, so sideways drift cannot carry a
		// flake past the upper ledge's surface.
		const upper = createPile(700, 22, { random, slides: false });
		// Full, the upper pile's surface stays put. A growing pile can rise past a flake that is
		// still above it, and that flake would sink through without a crossing.
		fill(upper);
		field.setLedges([ledgeAt(1, 50, 200, 700, upper)]);
		// Warm up with only the upper ledge: every flake in the gap between the ledges has
		// already crossed the upper ledge, so the lower ledge only gets snow from pass-through.
		for (let frame = 0; frame < 40 * 60; frame++) {
			field.step(SIXTY_PER_SECOND, frame * SIXTY_PER_SECOND);
		}
		const lower = createPile(200, 22, { random, slides: false });
		field.setLedges([
			ledgeAt(1, 50, 200, 700, upper),
			ledgeAt(2, 300, 450, 200, lower),
		]);
		for (let frame = 0; frame < 60 * 60; frame++) {
			field.step(SIXTY_PER_SECOND, frame * SIXTY_PER_SECOND);
		}
		expect(mean(Array.from(lower.heights))).toBeGreaterThan(0);
	});

	it("gives no snow to a ledge whose top is outside its clip", () => {
		const random = seeded(15);
		const field = createSnowField(random);
		field.resize(800, 600);
		const pile = createPile(300, 22, { random });
		field.setLedges([{ ...ledgeAt(1, 250, 450, 300, pile), clipTop: 500 }]);
		for (let frame = 0; frame < 20 * 60; frame++) {
			field.step(SIXTY_PER_SECOND, frame * SIXTY_PER_SECOND);
		}
		expect(mean(Array.from(pile.heights))).toBe(0);
	});

	it("gives no snow to a ledge whose top is below its clip bottom", () => {
		const random = seeded(24);
		const field = createSnowField(random);
		field.resize(800, 600);
		const clipped = createPile(300, 22, { random });
		const open = createPile(300, 22, { random });
		field.setLedges([
			{ ...ledgeAt(1, 250, 450, 300, clipped), clipBottom: 400 },
			ledgeAt(2, 250, 450, 300, open),
		]);
		for (let frame = 0; frame < 20 * 60; frame++) {
			field.step(SIXTY_PER_SECOND, frame * SIXTY_PER_SECOND);
		}
		expect(mean(Array.from(clipped.heights))).toBe(0);
		expect(mean(Array.from(open.heights))).toBeGreaterThan(0);
	});

	it("drops a lump at the lost snow and lets it fall without fading", () => {
		const field = createSnowField(seeded(25));
		field.resize(800, 600);
		field.setConditions({ intensity: 0, wind: 0 });
		const pile = createPile(300, 22, { random: seeded(26) });
		const ledge = ledgeAt(1, 250, 450, 300, pile);
		field.drop(ledge, [{ offset: 40, top: 20, height: 10 }]);
		expect(field.lumps).toHaveLength(1);
		const lump = field.lumps[0];
		expect(lump.x).toBe(290);
		expect(lump.y).toBe(435);
		const launchVelocity = lump.velocityY;
		field.step(0.1, 0);
		expect(field.lumps[0].velocityY).toBeCloseTo(launchVelocity + 52, 5);
	});

	it("removes a lump that leaves the bottom of the field", () => {
		const field = createSnowField(seeded(31));
		field.resize(800, 600);
		field.setConditions({ intensity: 0, wind: 0 });
		const pile = createPile(300, 22, { random: seeded(32) });
		field.drop(ledgeAt(1, 250, 450, 300, pile), [
			{ offset: 40, top: 20, height: 10 },
		]);
		for (let frame = 0; frame < 3 * 60; frame++)
			field.step(SIXTY_PER_SECOND, 0);
		expect(field.lumps).toHaveLength(0);
	});

	it("lets fallen snow pass a sliding ledge and settle on the ground below it", () => {
		const field = createSnowField(seeded(33));
		field.resize(800, 600);
		field.setConditions({ intensity: 0, wind: 0 });
		const middle = createPile(400, 22, { random: seeded(34) });
		const ground = createPile(400, 22, {
			random: seeded(35),
			slides: false,
		});
		field.setLedges([
			ledgeAt(1, 100, 320, 400, middle),
			ledgeAt(2, 100, 450, 400, ground),
		]);
		const origin = ledgeAt(
			3,
			100,
			200,
			400,
			createPile(400, 22, { random: seeded(36) })
		);
		const fallen = Array.from({ length: 20 }, (_, index) => ({
			offset: 210 + index * 4,
			top: 10,
			height: 5,
		}));
		field.drop(origin, fallen);
		for (let frame = 0; frame < 3 * 60; frame++)
			field.step(SIXTY_PER_SECOND, 0);
		expect(field.lumps).toHaveLength(0);
		expect(mean(Array.from(middle.heights))).toBe(0);
		expect(mean(Array.from(ground.heights))).toBeGreaterThan(0);
	});

	it("removes a lump in the frame it settles on the ground", () => {
		const field = createSnowField(seeded(37));
		field.resize(800, 600);
		field.setConditions({ intensity: 0, wind: 0 });
		const ground = createPile(400, 22, {
			random: seeded(38),
			slides: false,
		});
		field.setLedges([ledgeAt(1, 100, 450, 400, ground)]);
		field.drop(
			ledgeAt(
				2,
				100,
				200,
				400,
				createPile(400, 22, { random: seeded(39) })
			),
			[{ offset: 300, top: 10, height: 5 }]
		);
		for (
			let frame = 0;
			frame < 3 * 60 && mean(Array.from(ground.heights)) === 0;
			frame++
		) {
			field.step(SIXTY_PER_SECOND, 0);
		}
		expect(mean(Array.from(ground.heights))).toBeGreaterThan(0);
		expect(field.lumps).toHaveLength(0);
	});

	it("starts a partial shed's lump at the top of the lost snow, not inside what remains", () => {
		const field = createSnowField(seeded(27));
		field.resize(800, 600);
		field.setConditions({ intensity: 0, wind: 0 });
		const pile = createPile(300, 22, { random: seeded(28) });
		fill(pile);
		const ledge = ledgeAt(1, 250, 450, 300, pile);
		const piece = shed(pile, 0.5).find((fallen) => fallen.offset === 160);
		if (!piece) throw new Error("no piece");
		const remaining = pile.heights[40];
		field.drop(ledge, [piece]);
		const lump = field.lumps[0];
		expect(lump.y).toBeLessThanOrEqual(450 - remaining);
		expect(lump.y).toBeGreaterThanOrEqual(450 - piece.top);
	});

	it("keeps only the newest 200 lumps", () => {
		const field = createSnowField(seeded(29));
		field.resize(800, 600);
		const pile = createPile(300, 22, { random: seeded(30) });
		const ledge = ledgeAt(1, 250, 450, 300, pile);
		const fallen = Array.from({ length: 250 }, (_, index) => ({
			offset: index,
			top: 10,
			height: 1,
		}));
		field.drop(ledge, fallen);
		expect(field.lumps).toHaveLength(200);
		expect(field.lumps[0].x).toBe(250 + 50);
		expect(field.lumps[199].x).toBe(250 + 249);
	});

	it("has no flakes at intensity 0", () => {
		const field = createSnowField(seeded(16));
		field.resize(800, 600);
		field.setConditions({ intensity: 0, wind: 0 });
		field.step(SIXTY_PER_SECOND, 0);
		expect(field.flakes).toHaveLength(0);
	});

	it("moves flakes sideways with the wind", () => {
		const field = createSnowField(seeded(17));
		field.resize(800, 600);
		function meanShift(wind: number): number {
			field.setConditions({ intensity: 1, wind });
			const before = field.flakes.map((flake) => flake.x);
			for (let frame = 0; frame < 6; frame++)
				field.step(SIXTY_PER_SECOND, frame * SIXTY_PER_SECOND);
			return mean(
				field.flakes.map((flake, index) => flake.x - before[index])
			);
		}
		expect(meanShift(60)).toBeGreaterThan(2);
		expect(meanShift(-60)).toBeLessThan(-2);
	});

	it("never has more than 220 flakes", () => {
		const field = createSnowField(seeded(18));
		field.resize(2000, 1000);
		field.setConditions({ intensity: 1, wind: 0 });
		expect(field.flakes).toHaveLength(220);
		field.step(SIXTY_PER_SECOND, 0);
		expect(field.flakes).toHaveLength(220);
	});
});

describe("snow field in a strong wind", () => {
	it("brings a flake that leaves one side back at the other", () => {
		const field = createSnowField(seeded(5));
		field.resize(800, 600);
		field.setConditions({ intensity: 1, wind: 200 });
		for (let frame = 0; frame < 30 * 60; frame++)
			field.step(SIXTY_PER_SECOND, frame * SIXTY_PER_SECOND);
		const xs = field.flakes.map((flake) => flake.x);
		expect(Math.min(...xs)).toBeGreaterThanOrEqual(-20);
		expect(Math.max(...xs)).toBeLessThanOrEqual(820);
		const left = xs.filter((x) => x < 400).length;
		expect(left).toBeGreaterThan(xs.length * 0.35);
		expect(left).toBeLessThan(xs.length * 0.65);
	});

	it("wraps to the right side in a wind from the right", () => {
		const field = createSnowField(seeded(5));
		field.resize(800, 600);
		field.setConditions({ intensity: 1, wind: -200 });
		for (let frame = 0; frame < 30 * 60; frame++)
			field.step(SIXTY_PER_SECOND, frame * SIXTY_PER_SECOND);
		const xs = field.flakes.map((flake) => flake.x);
		expect(Math.min(...xs)).toBeGreaterThanOrEqual(-20);
		expect(Math.max(...xs)).toBeLessThanOrEqual(820);
	});
});

/** A floor that spans the window, at height `y`. */
function floor(y: number): Ledge {
	return {
		id: 1,
		x: 0,
		y,
		width: 1000,
		clipTop: 0,
		clipBottom: 800,
		pile: createPile(1000, 20, { slides: false }),
	};
}

describe("drop field", () => {
	it("has no drops at intensity 0", () => {
		const field = createDropField(() => 0.5);
		field.resize(1000, 800);
		field.setConditions({ intensity: 0, wind: 0 });
		expect(field.drops).toEqual([]);
	});

	it("never has more than 220 drops", () => {
		const field = createDropField(() => 0.5);
		field.resize(10000, 10000);
		expect(field.drops).toHaveLength(220);
	});

	it("reports each drop that lands, at the surface it hit, and no others", () => {
		let seed = 11;
		function random(): number {
			seed = (seed * 16807) % 2147483647;
			return seed / 2147483647;
		}
		const field = createDropField(random);
		field.resize(1000, 800);
		field.setLedges([floor(500)]);
		const landings: { x: number; y: number }[] = [];
		for (let frame = 0; frame < 120; frame++)
			field.step(1 / 30, (landing) => landings.push(landing));
		expect(landings.length).toBeGreaterThan(0);
		for (const landing of landings) expect(landing.y).toBe(500);

		const empty: { x: number; y: number }[] = [];
		field.setLedges([]);
		for (let frame = 0; frame < 120; frame++)
			field.step(1 / 30, (landing) => empty.push(landing));
		expect(empty).toEqual([]);
	});

	it("lets some drops fall on past a surface, so it rains below a card", () => {
		let seed = 11;
		function random(): number {
			seed = (seed * 16807) % 2147483647;
			return seed / 2147483647;
		}
		const field = createDropField(random);
		field.resize(1000, 800);
		field.setLedges([floor(200), { ...floor(600), id: 99 }]);
		const heights = new Set<number>();
		for (let frame = 0; frame < 240; frame++)
			field.step(1 / 30, (landing) => heights.add(landing.y));
		expect(heights).toEqual(new Set([200, 600]));
	});
});
