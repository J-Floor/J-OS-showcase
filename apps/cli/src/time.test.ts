import { describe, expect, it } from "vitest";

import { zoneClock, zoneCity, zoneDateTime, zoneIso, zoneTime } from "./time.ts";

const ZONE = "Europe/Zurich";

describe("site time", () => {
	it("shows the site's wall clock in winter and summer", () => {
		expect(zoneClock(new Date("2026-12-12T13:12:00Z"), ZONE)).toBe("14:12");
		expect(zoneClock(new Date("2026-07-01T12:12:00Z"), ZONE)).toBe("14:12");
	});

	it("reads an absolute time with the zone's city", () => {
		expect(zoneTime(new Date("2026-12-12T13:12:00Z"), ZONE)).toBe("14:12 Zurich time");
		expect(zoneDateTime(new Date("2026-12-12T13:12:00Z"), ZONE)).toBe("12 Dec 2026, 14:12 Zurich time");
	});

	it("names the zone by its city, underscores as spaces", () => {
		expect(zoneCity("Europe/Zurich")).toBe("Zurich");
		expect(zoneCity("America/New_York")).toBe("New York");
		expect(zoneCity("UTC")).toBe("UTC");
	});

	it("reads the same instant in another zone", () => {
		expect(zoneClock(new Date("2026-12-12T13:12:00Z"), "UTC")).toBe("13:12");
	});

	it("writes ISO 8601 with the offset in force", () => {
		expect(zoneIso(new Date("2026-12-12T13:12:00Z"), ZONE)).toBe("2026-12-12T14:12:00+01:00");
		expect(zoneIso(new Date("2026-07-01T12:12:00Z"), ZONE)).toBe("2026-07-01T14:12:00+02:00");
	});
});
