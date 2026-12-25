import { describe, expect, it } from "vitest";

import { windFall } from "./look.ts";

const BLOSSOM = ["#f4a6c0", "#f9c9d8", "#e986a8"];
const GREEN_LEAVES = ["#4f8f3a", "#7fae48", "#2f6f38"];
const AUTUMN_LEAVES = ["#c8641b", "#d99a2b", "#8a4b1c", "#7d8c2e"];

/** Noon in Zurich on the day, so the month is the same in every zone. */
function noonOn(day: string): Date {
	return new Date(`${day}T12:00:00Z`);
}

describe("what the wind carries", () => {
	it.each([
		["2027-03-01", BLOSSOM],
		["2027-05-31", BLOSSOM],
		["2027-06-01", GREEN_LEAVES],
		["2027-08-31", GREEN_LEAVES],
		["2027-09-01", AUTUMN_LEAVES],
		["2027-11-30", AUTUMN_LEAVES],
	])("carries the right leaves on %s", (day, colours) => {
		expect(windFall(noonOn(day))).toMatchObject({
			lands: "litter",
			colours,
		});
	});

	it.each(["2027-12-01", "2027-01-15", "2027-02-28"])(
		"carries nothing on %s but the gusts",
		(day) => {
			expect(windFall(noonOn(day))).toBeUndefined();
		}
	);
});
