import uFuzzy from "@leeoniya/ufuzzy";
import { beforeEach, describe, expect, it } from "vitest";

import { blockStorage } from "../../test/blockedStorage.ts";

import {
	addRecent,
	readRecents,
	scoreMatch,
	scoreMatches,
	writeRecents,
	type ScoreEntry,
} from "./CommandPalette.helpers.ts";

/**
 * The per-item scorer that `scoreMatches` replaced: one uFuzzy call per item,
 * per keyword and per term. Kept here as the oracle the batch path must match.
 */
function perItemScore(
	value: string,
	search: string,
	keywords: readonly string[] = []
): number {
	// oxlint-disable-next-line eslint/no-restricted-properties -- case-insensitive matching, not UI text
	const needle = search.trim().toLowerCase();
	if (!needle) return 1;
	const direct = substringScore(value, needle);
	if (direct > 0) return direct;
	const keyword = Math.max(
		0,
		...keywords.map((word) => substringScore(word, needle))
	);
	if (keyword > 0) return keyword * 0.4;

	const matcher = new uFuzzy({
		intraMode: 1 as unknown as uFuzzy.IntraMode.SingleError,
	});
	if (typoEveryTerm(matcher, value, needle)) return 0.15;
	return keywords.some((word) => typoEveryTerm(matcher, word, needle))
		? 0.15 * 0.4
		: 0;
}

function substringScore(text: string, needle: string): number {
	// oxlint-disable-next-line eslint/no-restricted-properties -- case-insensitive matching, not UI text
	const lowered = text.toLowerCase();
	const index = lowered.indexOf(needle);
	if (index === -1) return 0;
	if (lowered === needle) return 1;
	return index === 0 || lowered[index - 1] === " " ? 0.9 : 0.5;
}

function typoEveryTerm(matcher: uFuzzy, text: string, needle: string): boolean {
	const terms = matcher.split(needle);
	return (
		terms.length > 0 &&
		terms.every((term) => {
			const hits = matcher.filter([text], term);
			return hits !== null && hits.length > 0;
		})
	);
}

describe("scoreMatch", () => {
	it("scores an exact match highest", () => {
		expect(scoreMatch("Button", "Button")).toBe(1);
	});

	it("scores a word-start match above a mid-word match", () => {
		expect(scoreMatch("Number input", "input")).toBeGreaterThan(
			scoreMatch("Number input", "put")
		);
	});

	it("rejects a non-substring instead of fuzzy-matching it", () => {
		expect(scoreMatch("Implementing your own app", "menu")).toBe(0);
	});

	it("ignores case", () => {
		expect(scoreMatch("Button", "BUTTON")).toBe(1);
	});

	it("matches a keyword when the value does not match", () => {
		expect(
			scoreMatch("Combobox", "dropdown", ["dropdown"])
		).toBeGreaterThan(0);
	});

	it("ranks a keyword match below any match on the value itself", () => {
		const midWordValue = scoreMatch("Number input", "put");
		const exactKeyword = scoreMatch("Combobox", "put", ["put"]);
		expect(exactKeyword).toBeLessThan(midWordValue);
	});

	it("ignores keywords that do not match", () => {
		expect(scoreMatch("Combobox", "table", ["dropdown", "select"])).toBe(0);
	});

	it("shows everything for an empty search", () => {
		expect(scoreMatch("Button", "")).toBe(1);
		expect(scoreMatch("Button", "   ")).toBe(1);
	});

	it("forgives a transposed letter on the name", () => {
		expect(scoreMatch("Lovelace", "lovelcae")).toBeCloseTo(0.15);
	});

	it("ranks any substring match above a typo match", () => {
		expect(scoreMatch("Report", "put", ["output"])).toBeGreaterThan(
			scoreMatch("Smith", "smtih")
		);
	});

	it("forgives no typo in a short word", () => {
		expect(scoreMatch("Hopper", "hopr")).toBe(0);
		expect(scoreMatch("Ada Lovelace", "xd")).toBe(0);
		expect(scoreMatch("Ada Lovelace", "q")).toBe(0);
	});

	it("forgives a deleted letter on the name", () => {
		expect(scoreMatch("Lovelace", "lovlace")).toBeCloseTo(0.15);
	});

	it("matches every word of a typo search in any order", () => {
		expect(scoreMatch("Ada Lovelace", "lovelace ada")).toBeGreaterThan(0);
	});

	it("still rejects a loose match that is not a typo of a word", () => {
		expect(scoreMatch("Implementing your own app", "menu")).toBe(0);
	});

	it("ranks a typo on the name above the same typo on a keyword", () => {
		expect(scoreMatch("Lovelace", "lovlace")).toBeGreaterThan(
			scoreMatch("Combobox", "dropdwon", ["dropdown"])
		);
	});

	it("ranks a substring match above any typo match", () => {
		expect(scoreMatch("Lovelace", "love")).toBeGreaterThan(
			scoreMatch("Lovelace", "lovlace")
		);
	});
});

describe("scoreMatches", () => {
	const entries: ScoreEntry[] = [
		{ label: "Button" },
		{ label: "Lovelace", keywords: ["dropdown"] },
		{ label: "Combobox", keywords: ["dropdown", "select"] },
		{ label: "Ada Lovelace" },
		{ label: "Implementing your own app" },
		{ label: "Number input", keywords: ["field"] },
		{ label: "Dialog", keywords: ["modal", "overlay"] },
		{ label: "Hopper" },
	];

	it("scores every entry the same as the per-item path, on a mixed list", () => {
		for (const search of [
			"button",
			"lovlace",
			"dropdwon",
			"lovelace ada",
			"menu",
			"put",
			"dialg modal",
			"bttn",
			"xd",
			"  ",
			"",
		]) {
			expect(scoreMatches(entries, search), search).toEqual(
				entries.map((entry) =>
					perItemScore(entry.label, search, entry.keywords)
				)
			);
		}
	});

	it("returns one score per entry, in order", () => {
		expect(scoreMatches(entries, "lovlace")).toHaveLength(entries.length);
	});
});

describe("addRecent", () => {
	it("puts the newest value first", () => {
		expect(addRecent(["Dialog"], "Button", 5)).toEqual([
			"Button",
			"Dialog",
		]);
	});

	it("moves an existing value to the front instead of duplicating it", () => {
		expect(addRecent(["Dialog", "Button"], "Button", 5)).toEqual([
			"Button",
			"Dialog",
		]);
	});

	it("caps the list at max", () => {
		expect(addRecent(["b", "c", "d"], "a", 3)).toEqual(["a", "b", "c"]);
	});
});

describe("recents storage", () => {
	beforeEach(() => {
		localStorage.clear();
	});

	it("round-trips a list", () => {
		writeRecents("k", ["Button", "Dialog"]);
		expect(readRecents("k")).toEqual(["Button", "Dialog"]);
	});

	it("reads an unset key as empty", () => {
		expect(readRecents("missing")).toEqual([]);
	});

	it("stores the list as a JSON array", () => {
		writeRecents("k", ["Button"]);
		expect(localStorage.getItem("k")).toBe('["Button"]');
	});

	it("reads blocked storage as empty and writes to it without throwing", () => {
		const restore = blockStorage();
		try {
			expect(readRecents("k")).toEqual([]);
			expect(() => {
				writeRecents("k", ["Button"]);
			}).not.toThrow();
		} finally {
			restore();
		}
	});

	it("reads corrupt JSON as empty instead of throwing", () => {
		localStorage.setItem("k", "{not json");
		expect(readRecents("k")).toEqual([]);
	});

	it("reads a non-array payload as empty", () => {
		localStorage.setItem("k", JSON.stringify({ a: 1 }));
		expect(readRecents("k")).toEqual([]);
	});

	it("drops non-string entries", () => {
		localStorage.setItem("k", JSON.stringify(["Button", 3, null]));
		expect(readRecents("k")).toEqual(["Button"]);
	});
});
