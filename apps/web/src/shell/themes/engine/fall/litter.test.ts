import { describe, expect, it } from "vitest";

import {
	crossedLedges,
	GROUND_ID,
	indexLedges,
	type Ledge,
} from "./landing.ts";
import { createLitterField, type Litter } from "./litter.ts";
import { createPile } from "./pile.ts";

const CONFETTI: Litter = {
	lands: "litter",
	shape: "paper",
	colours: ["#e4312b", "#f6b91a"],
	area: 9000,
};

const LEAVES: Litter = {
	lands: "litter",
	shape: "leaf",
	colours: ["#c8641b"],
	area: 15000,
};

/** A deterministic stream of numbers in [0, 1). */
function seeded(seed: number): () => number {
	let state = seed;
	return () => {
		state = (state * 16807) % 2147483647;
		return state / 2147483647;
	};
}

function ledgeAt(y: number, width: number, id = 1, clip = 800): Ledge {
	return {
		id,
		x: 0,
		y,
		width,
		clipTop: 0,
		clipBottom: clip,
		pile: createPile(width, 20, { slides: false, random: () => 0.5 }),
	};
}

describe("createLitterField", () => {
	it("holds one piece of litter per area, and none for leaves in winter", () => {
		const field = createLitterField(CONFETTI, seeded(1));
		field.resize(1000, 900);
		expect(field.flutters).toHaveLength(Math.round((1000 * 900) / 9000));
		const winter = createLitterField(
			{ ...LEAVES, area: Infinity },
			seeded(2)
		);
		winter.resize(1000, 900);
		expect(winter.flutters).toHaveLength(0);
	});

	it("never holds more than 220 pieces", () => {
		const field = createLitterField(CONFETTI, seeded(3));
		field.resize(10000, 10000);
		expect(field.flutters).toHaveLength(220);
	});

	it("lets pieces lie on a surface, and sheds none while the surface is unseen", () => {
		const field = createLitterField(CONFETTI, seeded(4));
		const card = ledgeAt(300, 100);
		field.fill(card);
		const lying = field.lying(card).length;
		expect(lying).toBeGreaterThan(0);
		expect(field.shed(card, 1, false)).toEqual([]);
		expect(field.lying(card)).toHaveLength(0);
	});

	it("slides a share of the pieces off as paper that falls with gravity", () => {
		const field = createLitterField(CONFETTI, seeded(5));
		const card = ledgeAt(300, 100);
		field.fill(card);
		const before = field.lying(card).length;
		expect(field.shed(card, 0, true)).toEqual([]);
		expect(field.lying(card)).toHaveLength(before);
		const thrown = field.shed(card, 1, true);
		expect(thrown).toHaveLength(before);
		for (const bit of thrown) {
			expect(bit.gravity).toBe(240);
			expect(bit.fade).toBe(0.5);
			expect(bit.radius).toBe(3);
			expect(bit.paper?.shape).toBe("paper");
		}
	});

	it("lays a litter piece down where it landed, once a piece is in the air over a surface", () => {
		const field = createLitterField(CONFETTI, seeded(6));
		field.resize(1000, 800);
		const floor = ledgeAt(500, 1000);
		field.setLedges([floor]);
		for (let frame = 0; frame < 900; frame++)
			field.step(1 / 30, frame / 30);
		expect(field.lying(floor).length).toBeGreaterThan(0);
	});

	it("keeps a ground's litter up to its stacking limit, and drops the oldest", () => {
		const field = createLitterField(CONFETTI, seeded(7));
		field.resize(100, 800);
		const ground = ledgeAt(800, 100, GROUND_ID);
		field.setLedges([ground]);
		for (let frame = 0; frame < 3000; frame++)
			field.step(1 / 30, frame / 30);
		expect(field.lying(ground).length).toBeLessThanOrEqual(
			Math.floor((100 / 5) * 2.4)
		);
	});

	it("sheds a surface whose litter is too high, and throws the bits", () => {
		const field = createLitterField(CONFETTI, seeded(8));
		field.resize(100, 800);
		const card = ledgeAt(300, 100, 2);
		field.setLedges([card]);
		let thrown = 0;
		for (let frame = 0; frame < 3000 && thrown === 0; frame++)
			thrown += field.step(1 / 30, frame / 30).length;
		expect(thrown).toBeGreaterThan(0);
	});

	it("lays leaves out as leaves", () => {
		const field = createLitterField(LEAVES, seeded(9));
		field.resize(1000, 800);
		const card = ledgeAt(500, 1000);
		field.fill(card);
		const [bit] = field.shed(card, 1, true);
		expect(bit.paper?.shape).toBe("leaf");
	});

	it("drifts leaves sideways with the wind", () => {
		const still = createLitterField(LEAVES, seeded(10));
		const windy = createLitterField(LEAVES, seeded(10));
		still.resize(1000, 800);
		windy.resize(1000, 800);
		windy.setConditions({ intensity: 1, wind: 200 });
		const start = still.flutters.map((flutter) => flutter.x);
		still.step(1, 0);
		windy.step(1, 0);
		function drift(field: typeof still): number {
			return field.flutters.reduce(
				(sum, flutter, index) => sum + flutter.x - (start[index] ?? 0),
				0
			);
		}
		expect(drift(windy)).toBeGreaterThan(drift(still) + 1000);
	});
});

describe("crossedLedges with flat surfaces", () => {
	it("finds a ledge whose top the particle passes", () => {
		const ledge = ledgeAt(500, 100);
		const buckets = indexLedges([ledge]);
		expect(
			crossedLedges({ x: 50, y: 501 }, 499, buckets, (each) => each.y)
		).toEqual([ledge]);
		expect(
			crossedLedges({ x: 50, y: 499 }, 498, buckets, (each) => each.y)
		).toEqual([]);
	});
});
