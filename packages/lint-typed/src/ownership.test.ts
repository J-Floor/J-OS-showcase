import { describe, expect, test } from "bun:test";

import { ownerOf, rulesOf, typedRuleNames } from "./ownership.ts";
import type { RuleGroup } from "./types.ts";

describe("typedRuleNames", () => {
	test("gives the union of the rule keys of every group", () => {
		const groups: RuleGroup[] = [
			{
				files: ["**/*.ts"],
				rules: { "must-use-result": "error", "no-throw": "error" },
			},
			{
				files: ["**/*.test.ts"],
				rules: { "no-throw": "off", "no-ignored-return": "error" },
			},
		];

		expect([...typedRuleNames(groups)].sort()).toEqual([
			"must-use-result",
			"no-ignored-return",
			"no-throw",
		]);
	});

	test("no groups name no rules", () => {
		expect(typedRuleNames([]).size).toBe(0);
	});
});

describe("rulesOf", () => {
	test("reads the rules before a reason separator of two dashes", () => {
		expect(rulesOf(" foo -- why")).toEqual(["foo"]);
	});

	test("reads the rules before a reason separator of four dashes", () => {
		expect(rulesOf(" foo ---- why")).toEqual(["foo"]);
	});

	test("reads a comma list and drops empty names", () => {
		expect(rulesOf(" foo, bar,  -- why")).toEqual(["foo", "bar"]);
	});

	test("reads no rules from a bare reason", () => {
		expect(rulesOf(" -- why")).toEqual([]);
	});
});

describe("ownerOf", () => {
	const typed = new Set(["no-throw", "must-use-result"]);

	test("typed when every rule is typed", () => {
		expect(ownerOf(["no-throw"], typed)).toBe("typed");
	});

	test("oxlint when no rule is typed", () => {
		expect(ownerOf(["no-debugger"], typed)).toBe("oxlint");
	});

	test("mixed when typed and oxlint rules share the list", () => {
		expect(ownerOf(["no-throw", "no-debugger"], typed)).toBe("mixed");
	});
});
