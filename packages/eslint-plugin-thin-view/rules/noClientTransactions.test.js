import { describe, expect, it } from "bun:test";
import { fileURLToPath } from "node:url";

import { Linter, RuleTester } from "eslint";
import tseslint from "typescript-eslint";

import { noClientTransactions } from "./noClientTransactions.js";

RuleTester.describe = describe;
RuleTester.it = it;

const fixtures = fileURLToPath(new URL("fixtures", import.meta.url));
// Globs match paths relative to ESLint's working directory: run the tests
// from the package folder.
const VIEW_FILE = `${fixtures}/view/case.tsx`;
const OTHER_FILE = `${fixtures}/domain/case.ts`;
const OPTIONS = {
	viewFiles: ["rules/fixtures/view/**"],
	mutationCallees: ["mutateAsync", "mutation"],
};

const ruleTester = new RuleTester({
	languageOptions: {
		parser: tseslint.parser,
		parserOptions: { ecmaFeatures: { jsx: true } },
	},
});

function valid(name, code, filename = VIEW_FILE) {
	return { name, filename, code, options: [OPTIONS] };
}
function invalid(name, code) {
	return {
		...valid(name, code),
		errors: [{ messageId: "addBatchMutation" }],
	};
}

ruleTester.run("no-client-transactions", noClientTransactions, {
	valid: [
		valid(
			"reads several values together",
			"export const load = (ids: string[]) => Promise.all(ids.map((id) => fetch(id)));"
		),
		valid(
			"awaits a single write",
			"export async function save(id: string) { await saver.mutateAsync({ id }); }"
		),
		valid(
			"fires writes together outside the view files",
			"export const saveAll = (ids: string[]) => Promise.all(ids.map((id) => saver.mutateAsync({ id })));",
			OTHER_FILE
		),
	],
	invalid: [
		invalid(
			"maps ids to writes inside Promise.all",
			"export const saveAll = (ids: string[]) => Promise.all(ids.map((id) => saver.mutateAsync({ id })));"
		),
		invalid(
			"lists writes inside Promise.allSettled",
			"export const both = () => Promise.allSettled([first.mutation(x), second.mutation(y)]);"
		),
		invalid(
			"maps with a block callback that writes",
			`export async function saveAll(ids: string[]) {
        await Promise.all(
          ids.map(async (id) => {
            const input = { id };
            return saver.mutateAsync(input);
          })
        );
      }`
		),
		invalid(
			"calls a bare-identifier write inside Promise.all",
			"export const saveAll = (ids: string[]) => Promise.all(ids.map((id) => mutation(id)));"
		),
		invalid(
			"flat-maps to writes inside Promise.all",
			"export const saveAll = (groups: string[][]) => Promise.all(groups.flatMap((ids) => ids.map((id) => saver.mutateAsync({ id }))));"
		),
	],
});

function optionsConfig(options) {
	return {
		plugins: { thin: { rules: { check: noClientTransactions } } },
		rules: { "thin/check": ["error", options] },
	};
}

describe("no-client-transactions options", () => {
	const linter = new Linter({ configType: "flat" });

	it("refuses an empty viewFiles list", () => {
		expect(() =>
			linter.verify(
				"",
				optionsConfig({ viewFiles: [], mutationCallees: ["mutation"] })
			)
		).toThrow();
	});

	it("refuses an empty mutationCallees list", () => {
		expect(() =>
			linter.verify(
				"",
				optionsConfig({
					viewFiles: ["rules/fixtures/view/**"],
					mutationCallees: [],
				})
			)
		).toThrow();
	});

	it("accepts a non-empty pair of lists", () => {
		expect(() => linter.verify("", optionsConfig(OPTIONS))).not.toThrow();
	});
});
