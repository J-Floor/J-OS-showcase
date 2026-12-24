import { describe, expect, test } from "vitest";

import {
	type DropMotion,
	isAtRest,
	restingAbove,
	advanceMotion,
	strapPath,
} from "./dropMotion.ts";

/** Advance in 10 ms slices, reporting each slice's end time (s). */
function run(
	motion: DropMotion,
	seconds: number,
	onSlice?: (time: number) => void
): void {
	let time = 0;
	while (time < seconds) {
		advanceMotion(motion, 0.01);
		time += 0.01;
		onSlice?.(time);
	}
}

/** The first time the strap has caught the badge. */
function caughtAt(): number {
	const motion = restingAbove();
	let caught = -1;
	run(motion, 2, (time) => {
		if (caught < 0 && motion.caught) {
			caught = time;
		}
	});
	return caught;
}

describe("the arrival", () => {
	test("the strap catches the badge between 0.4 and 0.55 s", () => {
		const time = caughtAt();
		expect(time).toBeGreaterThanOrEqual(0.4);
		expect(time).toBeLessThanOrEqual(0.55);
	});

	test("the stretch never goes over 20px below rest", () => {
		const motion = restingAbove();
		let deepest = 0;
		run(motion, 8, () => {
			deepest = Math.max(deepest, motion.y);
		});
		expect(deepest).toBeLessThanOrEqual(20);
	});

	test("it is at rest within 8 s", () => {
		const motion = restingAbove();
		run(motion, 8);
		expect(isAtRest(motion)).toBe(true);
		expect(motion.y).toBe(0);
	});

	test("calm brings the angle under 0.5 degrees within 1 s", () => {
		const motion = restingAbove();
		run(motion, 0.6);
		motion.calm = true;
		run(motion, 1);
		expect(Math.abs(motion.a) * (180 / Math.PI)).toBeLessThan(0.5);
	});

	test("each swing is smaller than the one before", () => {
		const motion = restingAbove();
		const peaks: number[] = [];
		let previous = motion.a;
		let isRising = false;
		run(motion, 8, () => {
			const isTurning = motion.a < previous;
			if (isRising && !isTurning && motion.caught) {
				peaks.push(Math.abs(previous));
			}
			isRising = isTurning;
			previous = motion.a;
		});
		expect(peaks.length).toBeGreaterThan(1);
		for (let index = 1; index < peaks.length; index += 1) {
			expect(peaks[index]).toBeLessThan(peaks[index - 1] ?? 0);
		}
	});
});

describe("strapPath", () => {
	test("the strap is a straight line at y = 0", () => {
		expect(strapPath(-1, 0)).toBe("M-5 -150Q27.5 -30.0 60 90.0");
		expect(strapPath(1, 0)).toBe("M125 -150Q92.5 -30.0 60 90.0");
	});

	test("the strap bows out at y = -40", () => {
		expect(strapPath(-1, -40)).toBe("M-5 -150Q-29.4 -20.0 60 50.0");
		expect(strapPath(1, -40)).toBe("M125 -150Q149.4 -20.0 60 50.0");
	});
});
