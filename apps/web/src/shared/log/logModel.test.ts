import { describe, expect, it } from "vitest";

import {
	applyLogPatch,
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
	it("passes the page and the module on", () => {
		expect(logFilterOf({ page: "space", module: "door" })).toEqual({
			page: "space",
			module: "door",
		});
	});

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

describe("applyLogPatch", () => {
	it("clears the module when the page changes", () => {
		expect(
			applyLogPatch({ page: "space", module: "door" }, { page: "perks" })
		).toEqual({ page: "perks" });
	});

	it("clears the module when All is picked, with the page set to undefined", () => {
		expect(
			applyLogPatch(
				{ page: "space", module: "door" },
				{ page: undefined }
			)
		).toEqual({});
	});

	it("keeps the page when only the module changes", () => {
		expect(
			applyLogPatch(
				{ page: "space", module: "door" },
				{ module: undefined }
			)
		).toEqual({ page: "space" });
	});

	it("keeps a module the same patch sets", () => {
		expect(
			applyLogPatch({ page: "space" }, { page: "space", module: "tv" })
		).toEqual({ page: "space", module: "tv" });
	});
});
