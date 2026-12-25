import { afterEach, describe, expect, it, vi } from "vitest";

import { createGust, gustPaths, settleGust, stepGust } from "./gust.ts";

const FIELD = { width: 800, height: 600 };
const FRAME_SECONDS = 1 / 60;

/** Math.random at a fixed value: 0.5 puts a loop at the middle of its ranges
 *  and makes it turn to the left (below 0.75). */
function fixRandom(value: number): void {
	vi.spyOn(Math, "random").mockReturnValue(value);
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe("stepGust", () => {
	it("turns a full circle and comes back to where the loop began", () => {
		fixRandom(0.5);
		const gust = createGust(FIELD);
		gust.wait = 0;
		gust.loopAt = 0;

		let loopStart: { x: number; y: number } | undefined;
		for (
			let frame = 0;
			frame < 60 * 20 && loopStart === undefined;
			frame += 1
		) {
			const before = { x: gust.x, y: gust.y };
			stepGust(gust, FRAME_SECONDS, FIELD);
			if (gust.turn > 0) loopStart = before;
		}
		expect(loopStart).toBeDefined();
		const start = loopStart ?? { x: 0, y: 0 };

		while (gust.turn > 0) stepGust(gust, FRAME_SECONDS, FIELD);
		const distance = Math.hypot(gust.x - start.x, gust.y - start.y);
		expect(distance).toBeLessThan(gust.radius * 0.1);
	});

	it("leaves on the right, then comes back from the left", () => {
		fixRandom(0.5);
		const gust = createGust(FIELD);
		gust.wait = 0;
		gust.loopAt = Number.POSITIVE_INFINITY;
		gust.dir = 0;

		let leftAt: number | undefined;
		for (let frame = 0; frame < 60 * 30; frame += 1) {
			stepGust(gust, FRAME_SECONDS, FIELD);
			if (gust.gone) {
				leftAt = frame;
				break;
			}
		}
		expect(leftAt).toBeDefined();

		let isBackFromLeft = false;
		for (let frame = 0; frame < 60 * 30; frame += 1) {
			stepGust(gust, FRAME_SECONDS, FIELD);
			if (!gust.gone && gust.x <= 0 && gust.tail.length > 0) {
				isBackFromLeft = gust.x < 0;
				break;
			}
		}
		expect(isBackFromLeft).toBe(true);
	});

	it("draws the head's path from its tail, and a path with no points as a dot", () => {
		fixRandom(0.5);
		const gust = createGust(FIELD);
		expect(gustPaths(gust).trail).toBe("M-9-9");
		gust.wait = 0;
		gust.loopAt = Number.POSITIVE_INFINITY;
		for (let frame = 0; frame < 5; frame += 1)
			stepGust(gust, FRAME_SECONDS, FIELD);
		expect(gustPaths(gust).trail).toMatch(/^M-?\d+\.\d /);
	});
});

describe("settleGust", () => {
	it("leaves a path drawn, so the still picture shows the gust", () => {
		fixRandom(0.5);
		const gust = createGust(FIELD);
		settleGust(gust, FIELD);
		expect(gustPaths(gust).trail).not.toBe("M-9-9");
	});
});
