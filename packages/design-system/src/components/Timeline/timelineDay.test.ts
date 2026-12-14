import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { createTodayClock, dayLabel } from "./timelineDay.ts";
import { formatDate } from "./TimelineRow.tsx";

/** Local time, so the calendar days are the same in every zone. */
const NOW = new Date(2026, 0, 15, 14, 30).getTime();

describe("dayLabel", () => {
	const cases: [string, Date, string][] = [
		["today, early", new Date(2026, 0, 15, 0, 0, 1), "Today"],
		["today, late", new Date(2026, 0, 15, 23, 59, 59), "Today"],
		["yesterday, early", new Date(2026, 0, 14, 0, 0, 0), "Yesterday"],
		["yesterday, late", new Date(2026, 0, 14, 23, 59, 59), "Yesterday"],
		["two days ago", new Date(2026, 0, 13, 12, 0, 0), "DATE"],
		["a later day", new Date(2026, 0, 16, 9, 0, 0), "DATE"],
		["a year ago", new Date(2025, 0, 15, 9, 0, 0), "DATE"],
	];

	test.each(cases)("%s reads as %s", (_name, at, expected) => {
		const text = expected === "DATE" ? formatDate(at.getTime()) : expected;
		expect(dayLabel(at.getTime(), NOW)).toBe(text);
	});

	test("the boundary follows the day, not 24 hours: late yesterday is not today", () => {
		const justBeforeMidnight = new Date(2026, 0, 14, 23, 59, 59).getTime();
		const earlyNow = new Date(2026, 0, 15, 0, 0, 5).getTime();
		expect(dayLabel(justBeforeMidnight, earlyNow)).toBe("Yesterday");
	});

	test("yesterday is the previous calendar day across a spring-forward change", () => {
		// 2026-03-29 is a 23-hour day in much of Europe; the day before it is not 24h away.
		const now = new Date(2026, 2, 30, 1, 0).getTime();
		const sunday = new Date(2026, 2, 29, 12, 0).getTime();
		expect(dayLabel(sunday, now)).toBe("Yesterday");
	});
});

describe("createTodayClock", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(2026, 0, 14, 23, 58, 0));
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	test("stop cancels the pending midnight timer", () => {
		const clock = createTodayClock();
		clock.stop();
		expect(vi.getTimerCount()).toBe(0);
	});

	test("reads the current time, and advances at local midnight", () => {
		const clock = createTodayClock().now;
		const at = new Date(2026, 0, 14, 23, 59, 0).getTime();
		expect(dayLabel(at, clock())).toBe("Today");

		vi.advanceTimersByTime(2 * 60_000 + 1000);
		expect(dayLabel(at, clock())).toBe("Yesterday");
	});

	test("re-arms after each midnight, so the next day also advances", () => {
		const clock = createTodayClock().now;
		vi.advanceTimersByTime(2 * 60_000 + 1000);
		const dayTwo = new Date(2026, 0, 15, 9).getTime();
		expect(dayLabel(dayTwo, clock())).toBe("Today");
		vi.advanceTimersByTime(24 * 60 * 60_000);
		expect(dayLabel(dayTwo, clock())).toBe("Yesterday");
	});
});
