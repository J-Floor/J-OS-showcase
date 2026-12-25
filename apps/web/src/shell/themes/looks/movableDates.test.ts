import { describe, expect, it } from "vitest";

import {
	addDays,
	easterSunday,
	fasnachtRule,
	knabenschiessenRule,
	nthWeekday,
	sechselaeutenRule,
	streetParadeRule,
} from "./movableDates.ts";

describe("easterSunday", () => {
	it("gives the Gregorian Easter Sunday", () => {
		expect(easterSunday(2027)).toBe("2027-03-28");
		expect(easterSunday(2028)).toBe("2028-04-16");
		expect(easterSunday(2029)).toBe("2029-04-01");
		expect(easterSunday(2030)).toBe("2030-04-21");
	});
});

describe("addDays", () => {
	it("crosses month and year ends", () => {
		expect(addDays("2027-12-31", 1)).toBe("2028-01-01");
		expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
		expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
	});
});

describe("nthWeekday", () => {
	it("finds the second Saturday of August 2027 (14 August)", () => {
		expect(nthWeekday(2027, 8, 6, 2)).toBe("2027-08-14");
	});

	it("finds the third Monday of April 2028 (17 April)", () => {
		expect(nthWeekday(2028, 4, 1, 3)).toBe("2028-04-17");
	});
});

describe("fasnachtRule", () => {
	it("is 12 to 14 February 2027", () => {
		expect(fasnachtRule(2027)).toEqual({
			from: "2027-02-12",
			to: "2027-02-14",
		});
	});

	it("is 3 to 5 March 2028, after Ash Wednesday on 1 March", () => {
		expect(fasnachtRule(2028)).toEqual({
			from: "2028-03-03",
			to: "2028-03-05",
		});
	});
});

describe("sechselaeutenRule", () => {
	it("is 18 and 19 April 2027 (Sunday, then the third Monday)", () => {
		expect(sechselaeutenRule(2027)).toEqual({
			from: "2027-04-18",
			to: "2027-04-19",
		});
	});

	it("moves a week later when the third Monday is Easter Monday", () => {
		// Easter 2028 is 16 April, so Easter Monday is 17 April.
		expect(sechselaeutenRule(2028)).toEqual({
			from: "2028-04-23",
			to: "2028-04-24",
		});
	});
});

describe("streetParadeRule", () => {
	it("is 14 August 2027 and 12 August 2028", () => {
		expect(streetParadeRule(2027)).toEqual({
			from: "2027-08-14",
			to: "2027-08-14",
		});
		expect(streetParadeRule(2028)).toEqual({
			from: "2028-08-12",
			to: "2028-08-12",
		});
	});
});

describe("knabenschiessenRule", () => {
	it("is 11 to 13 September 2027 (Saturday to Monday)", () => {
		expect(knabenschiessenRule(2027)).toEqual({
			from: "2027-09-11",
			to: "2027-09-13",
		});
	});

	it("is 9 to 11 September 2028", () => {
		expect(knabenschiessenRule(2028)).toEqual({
			from: "2028-09-09",
			to: "2028-09-11",
		});
	});
});
