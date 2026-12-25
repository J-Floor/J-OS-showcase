import { describe, expect, it } from "vitest";

import {
	anniversaryAge,
	DATE_EXCEPTIONS,
	EVENTS,
	eventOn,
	movableRange,
} from "./calendar.ts";

/** The event a day shows. Moving dates are known for 2027. */
function on(day: string) {
	return eventOn(day);
}

describe("EVENTS", () => {
	it("lists the events in the spec's order, which decides overlaps", () => {
		expect([...EVENTS]).toEqual([
			"newYear",
			"christmas",
			"fasnacht",
			"easter",
			"anniversary",
			"sechselaeuten",
			"nationalDay",
			"streetParade",
			"knabenschiessen",
			"halloween",
		]);
	});
});

describe("fixed dates", () => {
	it("New Year is 31 December and 1 January, and wins over Christmas", () => {
		expect(on("2027-12-30")).toBe("christmas");
		expect(on("2027-12-31")).toBe("newYear");
		expect(on("2028-01-01")).toBe("newYear");
		expect(on("2028-01-02")).toBe("christmas");
	});

	it("Christmas runs from 1 December to 6 January", () => {
		expect(on("2027-11-30")).toBeUndefined();
		expect(on("2027-12-01")).toBe("christmas");
		expect(on("2028-01-06")).toBe("christmas");
		expect(on("2028-01-07")).toBeUndefined();
	});

	it("1 August is the national day", () => {
		expect(on("2027-07-31")).toBeUndefined();
		expect(on("2027-08-01")).toBe("nationalDay");
		expect(on("2027-08-02")).toBeUndefined();
	});

	it("Halloween is 31 October only", () => {
		expect(on("2027-10-30")).toBeUndefined();
		expect(on("2027-10-31")).toBe("halloween");
		expect(on("2027-11-01")).toBeUndefined();
	});
});

describe("moving dates in 2027", () => {
	it("Fasnacht is 12 to 14 February", () => {
		expect(on("2027-02-11")).toBeUndefined();
		expect(on("2027-02-12")).toBe("fasnacht");
		expect(on("2027-02-14")).toBe("fasnacht");
		expect(on("2027-02-15")).toBeUndefined();
	});

	it("Easter runs from Good Friday to Easter Monday (26 to 29 March 2027)", () => {
		expect(on("2027-03-25")).toBeUndefined();
		expect(on("2027-03-26")).toBe("easter");
		expect(on("2027-03-28")).toBe("easter");
		expect(on("2027-03-29")).toBe("easter");
		expect(on("2027-03-30")).toBeUndefined();
	});

	it("the anniversary is 16 April from 2027", () => {
		expect(on("2027-04-15")).toBeUndefined();
		expect(on("2027-04-16")).toBe("anniversary");
		expect(on("2027-04-17")).toBeUndefined();
		expect(on("2026-04-16")).toBeUndefined();
	});

	it("Sechseläuten is 18 and 19 April", () => {
		expect(on("2027-04-17")).toBeUndefined();
		expect(on("2027-04-18")).toBe("sechselaeuten");
		expect(on("2027-04-19")).toBe("sechselaeuten");
		expect(on("2027-04-20")).toBeUndefined();
	});

	it("Street Parade is 14 August", () => {
		expect(on("2027-08-13")).toBeUndefined();
		expect(on("2027-08-14")).toBe("streetParade");
		expect(on("2027-08-15")).toBeUndefined();
	});

	it("Knabenschiessen is 11 to 13 September", () => {
		expect(on("2027-09-10")).toBeUndefined();
		expect(on("2027-09-11")).toBe("knabenschiessen");
		expect(on("2027-09-13")).toBe("knabenschiessen");
		expect(on("2027-09-14")).toBeUndefined();
	});
});

describe("rules for 2028", () => {
	it("moving events follow their rule in any year, not only in a table", () => {
		expect(on("2028-03-03")).toBe("fasnacht"); // Friday after Ash Wednesday, 1 March
		expect(on("2028-03-05")).toBe("fasnacht");
		expect(on("2028-03-06")).toBeUndefined();
		expect(on("2028-04-23")).toBe("sechselaeuten"); // Easter Monday is 17 April
		expect(on("2028-04-24")).toBe("sechselaeuten");
		expect(on("2028-08-12")).toBe("streetParade");
		expect(on("2028-09-09")).toBe("knabenschiessen");
		expect(on("2028-09-11")).toBe("knabenschiessen");
	});

	it("Easter is calculated, so it shows in any year", () => {
		expect(on("2028-04-14")).toBe("easter"); // Good Friday 2028
	});
});

describe("exceptions", () => {
	it("an exception wins over the rule", () => {
		const exceptions = {
			2028: { fasnacht: { from: "2028-02-20", to: "2028-02-22" } },
		};
		expect(movableRange("fasnacht", 2028, exceptions)).toEqual({
			from: "2028-02-20",
			to: "2028-02-22",
		});
		// The rule still applies to the other events and years.
		expect(movableRange("fasnacht", 2027, exceptions)).toEqual({
			from: "2027-02-12",
			to: "2027-02-14",
		});
		expect(movableRange("streetParade", 2028, exceptions)).toEqual({
			from: "2028-08-12",
			to: "2028-08-12",
		});
	});

	it("the shipped table is empty, so every year follows the rules", () => {
		expect(DATE_EXCEPTIONS).toEqual({});
	});
});

describe("anniversaryAge", () => {
	it("is 1 on 16 April 2027, the first anniversary", () => {
		expect(anniversaryAge("2027-04-16")).toBe(1);
	});

	it("counts one more each year", () => {
		expect(anniversaryAge("2030-04-16")).toBe(4);
	});
});
