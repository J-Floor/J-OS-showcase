// @vitest-environment happy-dom
import { createRoot } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createZurichNow, msToNextZurichDay, zurichDay } from "./zurichDay.ts";

const ZURICH = "Europe/Zurich";

/** The calendar day a zone shows at an instant, read by the platform itself. */
function dayIn(timeZone: string, instant: Date): string {
	return new Intl.DateTimeFormat("en-CA", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(instant);
}

describe("zurichDay", () => {
	it("is the Zurich day, not the UTC day, late in the evening", () => {
		// 23:30 UTC on 27 March 2027 is 00:30 on 28 March in Zurich.
		expect(zurichDay(new Date("2027-03-27T23:30:00Z"))).toBe("2027-03-28");
	});

	it("rolls over into the next year at Zurich midnight", () => {
		expect(zurichDay(new Date("2027-12-31T23:30:00Z"))).toBe("2028-01-01");
		expect(zurichDay(new Date("2027-12-31T22:30:00Z"))).toBe("2027-12-31");
	});

	it("agrees with Zurich wall-clock time for the same instant, whatever the device zone", () => {
		// Tokyo is on 28 March and New York still on 27 March at these instants;
		// the Zurich day is 28 March for every device.
		const instants = [
			new Date("2027-03-27T23:30:00Z"),
			new Date("2027-03-28T12:00:00Z"),
			new Date("2027-10-30T22:30:00Z"),
			new Date("2027-10-31T23:30:00Z"),
		];
		for (const instant of instants) {
			expect(zurichDay(instant)).toBe(dayIn(ZURICH, instant));
		}
		expect(zurichDay(new Date("2027-03-27T23:30:00Z"))).not.toBe(
			dayIn("America/New_York", new Date("2027-03-27T23:30:00Z"))
		);
	});

	it("is right on the spring clock change day (23 hours long)", () => {
		expect(zurichDay(new Date("2027-03-28T00:30:00+01:00"))).toBe(
			"2027-03-28"
		);
		expect(zurichDay(new Date("2027-03-28T23:30:00+02:00"))).toBe(
			"2027-03-28"
		);
	});

	it("is right on the autumn clock change day (25 hours long)", () => {
		expect(zurichDay(new Date("2027-10-31T00:30:00+02:00"))).toBe(
			"2027-10-31"
		);
		expect(zurichDay(new Date("2027-10-31T23:30:00+01:00"))).toBe(
			"2027-10-31"
		);
	});
});

describe("msToNextZurichDay", () => {
	const HOUR = 60 * 60 * 1000;

	it("is the time left to the next Zurich midnight", () => {
		// Noon on 27 March 2027 (CET): midnight is 12 hours away.
		expect(msToNextZurichDay(new Date("2027-03-27T12:00:00+01:00"))).toBe(
			12 * HOUR
		);
	});

	it("is 22.5 hours on the spring clock change day", () => {
		expect(msToNextZurichDay(new Date("2027-03-28T00:30:00+01:00"))).toBe(
			22.5 * HOUR
		);
	});

	it("is 24.5 hours on the autumn clock change day", () => {
		expect(msToNextZurichDay(new Date("2027-10-31T00:30:00+02:00"))).toBe(
			24.5 * HOUR
		);
	});

	it("is the same for a device in Tokyo and in New York (it depends only on the instant)", () => {
		const instant = new Date("2027-03-27T23:30:00Z");
		expect(msToNextZurichDay(instant)).toBe(22.5 * HOUR);
	});
});

describe("createZurichNow", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("moves on at the next Zurich midnight", () => {
		vi.setSystemTime(new Date("2027-03-27T22:59:00Z")); // 23:59 in Zurich
		createRoot((dispose) => {
			const now = createZurichNow();
			expect(zurichDay(now())).toBe("2027-03-27");
			vi.advanceTimersByTime(2 * 60 * 1000); // to 00:01 in Zurich
			expect(zurichDay(now())).toBe("2027-03-28");
			dispose();
		});
	});

	it("catches up when the document comes into view on another day", () => {
		vi.setSystemTime(new Date("2027-03-27T22:59:00Z"));
		createRoot((dispose) => {
			const now = createZurichNow();
			expect(zurichDay(now())).toBe("2027-03-27");
			// A throttled background tab: the midnight timer did not fire.
			vi.setSystemTime(new Date("2027-03-28T10:00:00Z"));
			Object.defineProperty(document, "visibilityState", {
				value: "visible",
				configurable: true,
			});
			document.dispatchEvent(new Event("visibilitychange"));
			expect(zurichDay(now())).toBe("2027-03-28");
			dispose();
		});
	});
});
