import { describe, expect, it } from "vitest";

import { createFlashClock } from "./flashClock.ts";

const FRAME_SECONDS = 1 / 60;
const RUN_SECONDS = 600;

/** The moments, in seconds, at which the clock fires over a run. */
function firingTimes(random: () => number): number[] {
	const clock = createFlashClock(random);
	const times: number[] = [];
	let elapsed = 0;
	for (let frame = 0; elapsed < RUN_SECONDS; frame += 1) {
		elapsed = frame * FRAME_SECONDS;
		if (clock.advance(FRAME_SECONDS)) times.push(elapsed);
	}
	return times;
}

function gaps(times: readonly number[]): number[] {
	return times.slice(1).map((time, index) => time - (times[index] ?? 0));
}

describe("createFlashClock", () => {
	it("never fires two flashes less than 8 s apart, at either end of the random range", () => {
		for (const random of [() => 0, () => 0.999, () => 0.5]) {
			const between = gaps(firingTimes(random));
			expect(between.length).toBeGreaterThan(0);
			for (const gap of between)
				expect(gap).toBeGreaterThanOrEqual(8 - 1e-9);
		}
	});

	it("fires every 8 to 15 s, the first at 4 s", () => {
		const times = firingTimes(() => 0.5);
		expect(times[0]).toBeGreaterThanOrEqual(4);
		expect(times[0]).toBeLessThan(4 + FRAME_SECONDS * 2);
		for (const gap of gaps(times)) {
			expect(gap).toBeLessThanOrEqual(15 + FRAME_SECONDS * 2);
		}
	});

	it("does not fire while the time is still before the first flash", () => {
		const clock = createFlashClock(() => 0.5);
		expect(clock.advance(3)).toBe(false);
		expect(clock.advance(0.5)).toBe(false);
		expect(clock.advance(1)).toBe(true);
	});
});
