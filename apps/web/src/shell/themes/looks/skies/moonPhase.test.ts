import { describe, expect, it } from "vitest";

import { moonPhase } from "./moonPhase.ts";

describe("moonPhase", () => {
	it("is 0 at the new moon the count starts from", () => {
		expect(moonPhase(new Date(Date.UTC(2000, 0, 6, 18, 14)))).toBe(0);
	});

	it("is about 0.5 on 2026-12-24, the full moon", () => {
		const phase = moonPhase(new Date("2026-12-24T12:00:00Z"));
		expect(Math.abs(phase - 0.5)).toBeLessThan(0.03);
	});

	it("stays between 0 and 1 for a date before the epoch", () => {
		const phase = moonPhase(new Date("1999-06-01T00:00:00Z"));
		expect(phase).toBeGreaterThanOrEqual(0);
		expect(phase).toBeLessThan(1);
	});

	it("is the same a whole cycle later, to within a second", () => {
		const start = new Date("2026-12-01T00:00:00Z").getTime();
		const cycleMilliseconds = 29.530588853 * 864e5;
		const first = moonPhase(new Date(start));
		const later = moonPhase(new Date(start + cycleMilliseconds));
		expect(Math.abs(first - later)).toBeLessThan(1 / 86400 / 29.53);
	});
});
