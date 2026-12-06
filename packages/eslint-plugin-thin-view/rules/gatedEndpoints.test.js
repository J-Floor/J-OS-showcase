import { describe, it } from "bun:test";
import { fileURLToPath } from "node:url";

import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";

import { gatedEndpoints } from "./gatedEndpoints.js";

RuleTester.describe = describe;
RuleTester.it = it;

const fixtures = fileURLToPath(new URL("fixtures", import.meta.url));
// Globs match paths relative to ESLint's working directory: run the tests
// from the package folder.
const BACKEND_FILE = `${fixtures}/domain/case.ts`;
const OTHER_FILE = `${fixtures}/view/case.tsx`;
const OPTIONS = {
	backendFiles: ["rules/fixtures/domain/**"],
	allowedBuilders: ["allowedOne", "gate"],
	ignoreCallees: ["schemaHelper"],
};

const ruleTester = new RuleTester({
	languageOptions: {
		parser: tseslint.parser,
		parserOptions: { ecmaFeatures: { jsx: true } },
	},
});

function valid(name, code, filename = BACKEND_FILE) {
	return { name, filename, code, options: [OPTIONS] };
}
function invalid(name, code) {
	return {
		...valid(name, code),
		errors: [
			{
				messageId: "useAllowedBuilder",
				data: { builders: "allowedOne, gate" },
			},
		],
	};
}

ruleTester.run("gated-endpoints", gatedEndpoints, {
	valid: [
		valid(
			"exports an endpoint from an allowed builder",
			"export const a = allowedOne.query({});"
		),
		valid(
			"exports an endpoint from an allowed builder chain",
			'export const b = gate("view").the("x").mutation({});'
		),
		valid(
			"exports a value from an ignored callee",
			"export const c = schemaHelper.union();"
		),
		valid("exports a value that is not a call", "export const d = 1;"),
		valid(
			"default-exports a value that is not a call",
			"export default 1;"
		),
		valid(
			"awaits an endpoint from an allowed builder",
			"export const n = await allowedOne.query({});"
		),
		valid(
			"exports a raw endpoint outside the backend files",
			"export const e = rawQuery({});",
			OTHER_FILE
		),
		valid(
			"exports an endpoint from an allowed builder through a non-null assertion",
			"export const m = gate!.query({});"
		),
	],
	invalid: [
		invalid(
			"exports an endpoint from a raw builder",
			"export const e = rawQuery({});"
		),
		invalid(
			"exports a typed endpoint from a raw builder",
			"export const f: Typed = rawMutation({});"
		),
		invalid(
			"exports an endpoint from an unknown builder",
			"export const g = unknownThing.query({});"
		),
		invalid(
			"exports an endpoint from a raw builder cast with as",
			"export const h = rawQuery({}) as any;"
		),
		invalid(
			"exports an endpoint from a raw builder checked with satisfies",
			"export const i = rawQuery({}) satisfies Q;"
		),
		invalid(
			"exports an endpoint from a raw builder called with an optional call",
			"export const j = rawQuery?.({});"
		),
		invalid(
			"exports an endpoint from a raw builder with let",
			"export let k = rawQuery({});"
		),
		invalid(
			"exports an endpoint from a raw builder as the default export",
			"export default rawQuery({});"
		),
		invalid(
			"exports an endpoint from a raw builder awaited at the top level",
			"export const n = await rawQuery({});"
		),
		invalid(
			"exports an endpoint from a raw builder with var",
			"export var v = rawQuery({});"
		),
	],
});
