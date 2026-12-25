import { describe, expect, it } from "vitest";

import type { Size } from "../../engine/size.ts";

import { beatOf, createBats, poseOf, stepBat } from "./bats.ts";

const BOUNDS: Size = { width: 800, height: 600 };
const FRAME = 1 / 60;
const MINUTE_FRAMES = 3600;

describe("bats in flight", () => {
	it("stay in bounds for 60 simulated seconds", () => {
		const bats = createBats(BOUNDS);
		let elapsed = 0;
		for (let frame = 0; frame < MINUTE_FRAMES; frame += 1) {
			elapsed += FRAME;
			for (const bat of bats) {
				stepBat(bat, FRAME, elapsed, BOUNDS);
				expect(bat.x).toBeGreaterThanOrEqual(0);
				expect(bat.x).toBeLessThanOrEqual(BOUNDS.width);
				expect(bat.y).toBeGreaterThanOrEqual(0);
				expect(bat.y).toBeLessThanOrEqual(BOUNDS.height);
			}
		}
	});

	it("keep a bat in bounds when it starts outside the margin", () => {
		const bat = createBats(BOUNDS).at(0);
		if (!bat) throw new Error("no bat");
		bat.x = BOUNDS.width + 500;
		bat.y = -300;

		stepBat(bat, FRAME, FRAME, BOUNDS);

		expect(bat.x).toBeLessThanOrEqual(BOUNDS.width);
		expect(bat.y).toBeGreaterThanOrEqual(0);
	});

	it("move from frame to frame", () => {
		const bat = createBats(BOUNDS).at(0);
		if (!bat) throw new Error("no bat");
		const start = { x: bat.x, y: bat.y };

		let elapsed = 0;
		for (let frame = 0; frame < 120; frame += 1) {
			elapsed += FRAME;
			stepBat(bat, FRAME, elapsed, BOUNDS);
		}

		expect(Math.hypot(bat.x - start.x, bat.y - start.y)).toBeGreaterThan(1);
	});

	it("makes four bats, the largest first", () => {
		const bats = createBats(BOUNDS);

		const radii = bats.map((bat) => bat.radius);
		[30, 24, 18.6, 15].forEach((radius, index) => {
			expect(radii[index]).toBeCloseTo(radius);
		});
	});
});

describe("a bat's pose", () => {
	it("holds its wings flat at rest", () => {
		const bat = createBats(BOUNDS).at(0);
		if (!bat) throw new Error("no bat");

		const pose = poseOf(bat, 0);

		expect(pose.wingAngle).toBeCloseTo(0);
		expect(pose.fold).toBe(1);
	});

	it("folds its wings on the way up", () => {
		const bat = createBats(BOUNDS).at(0);
		if (!bat) throw new Error("no bat");
		bat.phase = Math.PI;

		const pose = poseOf(bat, 1);

		expect(pose.fold).toBeLessThan(1);
	});

	it("beats softer in a dive than in flight", () => {
		const bat = createBats(BOUNDS).at(0);
		if (!bat) throw new Error("no bat");

		bat.dir = Math.PI / 2;
		expect(beatOf(bat)).toBeCloseTo(0.45);
		bat.dir = 0;
		expect(beatOf(bat)).toBe(1);
	});
});
