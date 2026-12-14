import { describe, expect, it } from "vitest";

import type { ArgumentKind, ArgumentSpec } from "./flags.ts";
import { examplePositionsOf, exampleOf, parseFlagValue, placeholderOf } from "./flagKinds.ts";

/** A spec of one kind, the way the flag reader builds it: the table decides how each kind reads. */
/** The site zone the flag reader gives a zoned or time flag, as the manifest carries it. */
const SITE_ZONE = "Europe/Zurich";

function specOf(kind: ArgumentKind, extra: Partial<ArgumentSpec> = {}): ArgumentSpec {
	return { name: "value", flag: "value", kind, optional: false, zone: SITE_ZONE, ...extra };
}

const ZURICH_WINTER = "2026-12-17T18:00:00+01:00[Europe/Zurich]";
const ZURICH_SUMMER = "2026-07-01T12:00:00+02:00[Europe/Zurich]";
const DATE_MS = Date.UTC(2026, 11, 31);

describe("a zoned flag reads its wall clock in the zone its spec carries", () => {
	it("reads the local time in that zone, not in a constant", () => {
		const reading = parseFlagValue(specOf("zoned", { zone: "America/New_York" }), "2026-12-17 18:00");
		expect(reading._unsafeUnwrap()).toBe("2026-12-17T18:00:00-05:00[America/New_York]");
	});
});

describe("the flag-kind table reads each kind", () => {
	it.each<[string, ArgumentSpec, string, unknown]>([
		["text", specOf("string"), "some text", "some text"],
		["a number", specOf("number"), "3", 3],
		["an id", specOf("id", { table: "people", resolvable: true }), "Alan", "Alan"],
		["a choice", specOf("choice", { choices: ["about", "by"] }), "by", "by"],
		["a choice of numbers", specOf("choice", { choices: ["7", "30"], numeric: true }), "30", 30],
		["a date as epoch ms", specOf("date", { numeric: true }), "2026-12-31", DATE_MS],
		["a date as text", specOf("date", { numeric: false }), "2026-12-31", "2026-12-31"],
		["an instant with its offset", specOf("time"), "2026-12-17T18:00:00+01:00", Date.parse("2026-12-17T18:00:00+01:00")],
		["a zoned time in winter", specOf("zoned"), "2026-12-17 18:00", ZURICH_WINTER],
		["a zoned time in summer", specOf("zoned"), "2026-07-01 12:00", ZURICH_SUMMER],
		["a full zoned string", specOf("zoned"), ZURICH_WINTER, ZURICH_WINTER],
		["a zoned time the clocks skip reads as the later instant", specOf("zoned"), "2026-03-29 02:30", "2026-03-29T03:30:00+02:00[Europe/Zurich]"],
		["a zoned time the clocks repeat reads as the earlier instant", specOf("zoned"), "2026-10-25 02:30", "2026-10-25T02:30:00+02:00[Europe/Zurich]"],
		["a zoned time just after the clocks go back", specOf("zoned"), "2026-10-25 03:30", "2026-10-25T03:30:00+01:00[Europe/Zurich]"],
		["JSON", specOf("json"), '{"a":1}', { a: 1 }],
		["a list of ids", specOf("list", { item: "id", table: "people", resolvable: true }), "Alan,k57abc", ["Alan", "k57abc"]],
		["a list of words", specOf("list", { item: "choice", choices: ["ai", "fintech"] }), "ai,fintech", ["ai", "fintech"]],
	])("%s", (_, spec, raw, expected) => {
		expect(parseFlagValue(spec, raw)._unsafeUnwrap()).toEqual(expected);
	});

	it.each<[string, ArgumentSpec, string]>([
		["a date that is not a day", specOf("date", { numeric: true }), "2026-02-31"],
		["a date with a time", specOf("date", { numeric: true }), "2026-12-31 10:00"],
		["an instant with no offset", specOf("time"), "2026-12-17T18:00:00"],
		["a zoned time in another zone", specOf("zoned"), "2026-12-17 18:00 Pacific"],
		["a zoned time with no time", specOf("zoned"), "2026-12-17"],
		["a number that is not one", specOf("number"), "three"],
		["a choice outside the list", specOf("choice", { choices: ["about", "by"] }), "both-ways"],
		["JSON that does not parse", specOf("json"), "{nope"],
		["an empty list item", specOf("list", { item: "id" }), "Alan,,k57abc"],
	])("refuses %s, naming the flag", (_, spec, raw) => {
		const error = parseFlagValue(spec, raw)._unsafeUnwrapErr();
		expect(error.message.startsWith("--value ")).toBe(true);
	});
});

describe("every kind's example reads back as a value of that kind", () => {
	const kinds: [ArgumentKind, Partial<ArgumentSpec>][] = [
		["string", {}],
		["number", {}],
		["id", { table: "people", resolvable: true }],
		["id", { table: "events" }],
		["choice", { choices: ["about", "by"] }],
		["date", { numeric: true }],
		["date", { numeric: false }],
		["time", {}],
		["zoned", {}],
		["json", {}],
		["list", { item: "id" }],
	];
	it.each(kinds)("%s %j", (kind, extra) => {
		const spec = specOf(kind, extra);
		expect(placeholderOf(spec)).not.toBe("");
		expect(parseFlagValue(spec, exampleOf(spec)).isOk()).toBe(true);
	});
});

describe("examples", () => {
	it("names a record with a fake name, never a person's name for every table", () => {
		// The examples are the server's declared fake names for the table (`tables.perks.examples`).
		const example = exampleOf(specOf("id", { resolvable: true, table: "perks", examples: ["Example perk", "Example discount"] }));
		expect(example).not.toBe("Alan");
		expect(example).toBe("Example perk");
	});

	it("gives a list two different names", () => {
		const [first = "", second = ""] = exampleOf(specOf("list", { item: "id", resolvable: true, table: "people" })).split(",");
		expect(first).not.toBe("");
		expect(second).not.toBe(first);
	});

	it("gives the second time flag of a command a time after the first", () => {
		const starts = specOf("zoned", { name: "startsAtLocal" });
		const ends = specOf("zoned", { name: "endsAtLocal" });
		const positions = examplePositionsOf([starts, ends]);
		const start = exampleOf(starts, positions.get("startsAtLocal") ?? 0);
		const end = exampleOf(ends, positions.get("endsAtLocal") ?? 0);
		expect(start).toBe("2026-12-17 18:00");
		expect(end).toBe("2026-12-17 21:00");
	});

	it("shows an entity key as a table and a name", () => {
		const spec = specOf("string", { entityKey: ["perks", "events"], entityKeyExample: "perks:Example perk" });
		expect(placeholderOf(spec)).toBe("<table>:<name or id>");
		expect(exampleOf(spec)).toBe("perks:Example perk");
	});
});
