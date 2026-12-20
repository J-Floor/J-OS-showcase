/**
 * `verbatimModuleSyntax` keeps `import { type X } from "./m"` as `import {} from "./m"`,
 * so the module is loaded. `import type { X }` is removed.
 */
import { describe, expect, test } from "bun:test";

import { buildGraph } from "./graph.ts";
import { writeRepository } from "./testRepository.ts";
import type { WorkspacePackage } from "./workspaces.ts";

const PACKAGE: WorkspacePackage = {
	dir: "pkg",
	name: "@t/pkg",
	testScript: "vitest run",
	supportsFileArgs: true,
	exportsMap: new Map(),
	wildcardExports: [],
	workspaceDeps: new Set(),
};

function graphOver(importer: string) {
	const root = writeRepository(
		{
			"package.json": '{"name":"root","workspaces":["pkg"]}\n',
			"pkg/package.json": '{"name":"@t/pkg"}\n',
			"pkg/src/a.ts": "export type A = string;\nexport const a = 1;\n",
			"pkg/src/b.ts": "export const b = 2;\n",
			"pkg/src/index.ts":
				'export { a } from "./a.ts";\nexport type { A } from "./a.ts";\nexport { b } from "./b.ts";\n',
			"pkg/src/user.ts": `${importer}\n`,
		},
		"type-imports-"
	);
	return buildGraph(root, [PACKAGE]);
}

function edgesOf(importer: string): { exact: string[]; broad: string[] } {
	const graph = graphOver(importer);
	return {
		exact: [...(graph.dependencies.get("pkg/src/user.ts") ?? [])],
		broad: [...(graph.broadDependencies.get("pkg/src/user.ts") ?? [])],
	};
}

describe("imports that name types", () => {
	test.each([
		'import { type A } from "./a.ts";\nexport type U = A;',
		'export { type A } from "./a.ts";',
	])(
		"a statement with only inline types loads the module: %s",
		(importer) => {
			expect(edgesOf(importer).exact).toEqual(["pkg/src/a.ts"]);
		}
	);

	test("a comment between inline types does not hide the statement", () => {
		expect(
			edgesOf(
				'import {\n\ttype A, // the note\n} from "./a.ts";\nexport type U = A;'
			).exact
		).toEqual(["pkg/src/a.ts"]);
	});

	test("inline types with a comment do not cancel another use of the whole index file", () => {
		expect(
			edgesOf(
				'import {\n\ttype A, // the note\n} from "./index.ts";\nexport type U = A;\nexport const all = import("./index.ts");'
			).exact
		).toEqual(["pkg/src/index.ts"]);
	});

	test("a comment before the first inline type does not hide the statement", () => {
		expect(
			edgesOf(
				'import {\n\t// the note\n\ttype A,\n} from "./a.ts";\nexport type U = A;'
			).exact
		).toEqual(["pkg/src/a.ts"]);
	});

	test("a file that starts with a hashbang keeps its imports", () => {
		expect(
			edgesOf(
				'#!/usr/bin/env bun\nimport { b } from "./b.ts";\nexport const u = b;'
			).exact
		).toEqual(["pkg/src/b.ts"]);
	});

	test("an import type statement loads nothing", () => {
		expect(
			edgesOf('import type { A } from "./a.ts";\nexport type U = A;')
		).toEqual({ exact: [], broad: [] });
	});

	test("an inline type from an index file loads the index, and follows no name", () => {
		expect(
			edgesOf('import { type A } from "./index.ts";\nexport type U = A;')
		).toEqual({ exact: [], broad: ["pkg/src/index.ts"] });
	});

	test("a type next to a value does not stand for the whole index file", () => {
		expect(
			edgesOf(
				'import { b, type A } from "./index.ts";\nexport const u: A = String(b);'
			)
		).toEqual({ exact: ["pkg/src/b.ts"], broad: ["pkg/src/index.ts"] });
	});
});
