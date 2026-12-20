import { describe, expect, test } from "bun:test";

import { parseModuleInfo } from "./barrels.ts";

const NOT_BARREL_CASES = [
	{
		title: "a file with code of its own",
		source: 'export { a } from "./x";\nexport const b = 1;\n',
	},
	{
		title: "an import in an index file",
		source: 'import { z } from "./z";\nexport { a } from "./x";\n',
	},
	{ title: "export *", source: 'export * from "./x";\n' },
	{ title: "an empty file", source: "" },
	{
		title: "a file with only comments",
		source: '// export { a } from "./x";\n/* export { b } from "./y" */\n',
	},
	{
		title: "an export held in a string",
		source: "const text = \"export { a } from './x';\";\n",
	},
];

const STATEMENT_CASES = [
	{
		title: "a named import across lines, with renames and inline types",
		source: [
			"import Default, {",
			"\ta, // the first",
			"\tb as renamed,",
			"\ttype C,",
			'} from "./m";',
		].join("\n"),
		statements: [
			{ spec: "./m", precise: true, names: ["default", "a", "b"] },
		],
	},
	{
		title: "namespace, empty and type-only imports are not precise",
		source: [
			'import * as ns from "./ns";',
			'import {} from "./empty";',
			'import type { T } from "./types";',
		].join("\n"),
		statements: [
			{ spec: "./ns", precise: false, names: [] },
			{ spec: "./empty", precise: false, names: [] },
			{ spec: "./types", precise: false, names: ["T"] },
		],
	},
	{
		title: "braces with only inline types take no value",
		source: 'import { type A, type B as C } from "./m";\n',
		statements: [{ spec: "./m", precise: true, names: [] }],
	},
	{
		title: "dynamic imports and require calls are not statements",
		source: 'const x = await import("./dyn");\nconst y = require("./req");\n',
		statements: [],
	},
	{
		title: "a URL in a string does not hide the import after it",
		source: 'const url = "https://example.com/a";\nimport { a } from "./m";\n',
		statements: [{ spec: "./m", precise: true, names: ["a"] }],
	},
	{
		title: "a glob in a line comment does not hide the imports after it",
		source: '// see apps/web/*.pdf in .gitignore\nimport { a } from "./m";\n/* end */\n',
		statements: [{ spec: "./m", precise: true, names: ["a"] }],
	},
	{
		title: "an import inside a template literal is not a statement",
		source: "const text = `import { a } from './m'`;\n",
		statements: [],
	},
];

describe("parseModuleInfo barrel detection", () => {
	test.each(NOT_BARREL_CASES)("$title is not a barrel", ({ source }) => {
		expect(parseModuleInfo(source).barrelEntries).toBeUndefined();
	});

	test("reads a barrel's re-exports and renames; type-only exports are not value names", () => {
		const info = parseModuleInfo(
			'export { a, b as c, type D } from "./x";\nexport type { T } from "./t";\n'
		);
		expect(info.barrelEntries).toEqual([
			{ exported: "a", imported: "a", spec: "./x" },
			{ exported: "c", imported: "b", spec: "./x" },
		]);
		expect(info.statements).toEqual([
			{ spec: "./x", precise: true, names: ["a", "b"] },
			{ spec: "./t", precise: false, names: [] },
		]);
	});

	test("a barrel with only type-only exports is a barrel with no value names", () => {
		const info = parseModuleInfo('export type { T } from "./t";\n');
		expect(info.barrelEntries).toEqual([]);
	});
});

describe("parseModuleInfo statements", () => {
	test.each(STATEMENT_CASES)("$title", ({ source, statements }) => {
		expect(parseModuleInfo(source).statements).toEqual(statements);
	});
});
