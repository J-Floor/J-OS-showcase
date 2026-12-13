import { describe, expect, it } from "vitest";

import { zurichClock, zurichDateTime, zurichIso } from "./time.ts";

describe("site time", () => {
	it("shows the Zurich wall clock in winter and summer", () => {
		expect(zurichClock(new Date("2026-12-12T13:12:00Z"))).toBe("14:12");
		expect(zurichClock(new Date("2026-07-01T12:12:00Z"))).toBe("14:12");
	});

	it("reads an absolute time with the Zurich label", () => {
		expect(zurichDateTime(new Date("2026-12-12T13:12:00Z"))).toBe(
			"12 Dec 2026, 14:12 Zurich time"
		);
	});

	it("writes ISO 8601 with the offset in force", () => {
		expect(zurichIso(new Date("2026-12-12T13:12:00Z"))).toBe("2026-12-12T14:12:00+01:00");
		expect(zurichIso(new Date("2026-07-01T12:12:00Z"))).toBe("2026-07-01T14:12:00+02:00");
	});
});
