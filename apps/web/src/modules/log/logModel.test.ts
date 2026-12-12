import { describe, expect, it } from "vitest";

import {
	dayOf,
	fromOfDay,
	isEmptyRange,
	lastDayOf,
	logFilterOf,
	toOfDay,
} from "./logModel.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

describe("day and epoch", () => {
	it("a picked day round-trips through from and to", () => {
		expect(dayOf(fromOfDay("2026-03-05"))).toBe("2026-03-05");
		expect(lastDayOf(toOfDay("2026-03-05"))).toBe("2026-03-05");
	});

	it("from is local midnight and to is the midnight after the last day", () => {
		expect(toOfDay("2026-03-05") - fromOfDay("2026-03-05")).toBe(DAY_MS);
	});
});

describe("isEmptyRange", () => {
	it("is true when To is not after From", () => {
		const url = {
			from: fromOfDay("2026-03-10"),
			to: toOfDay("2026-03-05"),
		};
		expect(isEmptyRange(url)).toBe(true);
	});

	it("is false while a search is set, since search ignores the dates", () => {
		expect(
			isEmptyRange({
				q: "roof",
				from: fromOfDay("2026-03-10"),
				to: toOfDay("2026-03-05"),
			})
		).toBe(false);
	});

	it("is false for a single day and for an open end", () => {
		expect(
			isEmptyRange({
				from: fromOfDay("2026-03-10"),
				to: toOfDay("2026-03-10"),
			})
		).toBe(false);
		expect(isEmptyRange({ from: fromOfDay("2026-03-10") })).toBe(false);
	});
});

describe("logFilterOf", () => {
	it("keeps the server fields and drops the search and the entry", () => {
		expect(
			logFilterOf({
				module: "tasks",
				actor: "p1" as never,
				from: 1,
				q: "x",
				entry: "e",
			})
		).toEqual({ module: "tasks", actor: "p1", from: 1 });
	});
});
