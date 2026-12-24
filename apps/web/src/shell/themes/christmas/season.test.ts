import { describe, expect, it } from "vitest";

import { christmasOn } from "./season.ts";

/** A local-time moment, so the test reads the same in every time zone. */
function at(year: number, month: number, day: number, hour = 12): Date {
	return new Date(year, month - 1, day, hour);
}

describe("christmasOn", () => {
	it.each([
		["the day before it starts", at(2026, 11, 30), false],
		["1 December, its first moment", at(2026, 12, 1, 0), true],
		["6 January, its last day", at(2027, 1, 6, 23), true],
		["7 January, the day after", at(2027, 1, 7, 0), false],
	])("%s", (_name, now, on) => {
		expect(christmasOn(now) !== undefined).toBe(on);
	});

	it("names the edition by the year of its December", () => {
		expect(christmasOn(at(2026, 12, 24))?.edition).toBe("christmas-2026");
		expect(christmasOn(at(2027, 1, 6))?.edition).toBe("christmas-2026");
	});

	it("starts a new edition on 1 December", () => {
		expect(christmasOn(at(2027, 12, 1))?.edition).toBe("christmas-2027");
	});

	it("offers the theme by name, label and icon", () => {
		expect(christmasOn(at(2026, 12, 24))).toEqual({
			name: "christmas",
			label: "Christmas",
			icon: "ac_unit",
			edition: "christmas-2026",
		});
	});
});
