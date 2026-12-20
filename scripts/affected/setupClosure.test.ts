/**
 * A test config names its setup files as string literals, with or without a leading
 * `./`, and a setup file that is not in the config's closure would change a pass
 * without ending it. An entry that names no file ends the record of the package.
 */
import { describe, expect, test } from "bun:test";
import path from "node:path";

import { buildGraph } from "./graph.ts";
import { createFileReader, type FileReader } from "./passedFiles.ts";
import { configClosureOf, testRootsOf } from "./passedShaping.ts";
import { planAffectedTests } from "./plan.ts";
import { writeRepository } from "./testRepository.ts";
import { discoverWorkspaces, type WorkspacePackage } from "./workspaces.ts";

const REPOSITORY_ROOT = path.resolve(import.meta.dir, "../..");
const PACKAGE: WorkspacePackage = {
	dir: "pkg",
	name: "@t/pkg",
	testScript: "vitest run",
	supportsFileArgs: true,
	exportsMap: new Map(),
	wildcardExports: [],
	workspaceDeps: new Set(),
};

function readerOver(root: string, workspaces: WorkspacePackage[]): FileReader {
	const graph = buildGraph(root, workspaces);
	return createFileReader({
		repositoryRoot: root,
		dependencies: graph.dependencies,
		globDependencies: graph.globDependencies,
		workspaces,
		barrels: graph.barrels,
		broadDependencies: graph.broadDependencies,
		mockCandidates: graph.mockCandidates,
	});
}

describe("the setup files of the repository's test configs are in the config closure", () => {
	const workspaces = discoverWorkspaces(REPOSITORY_ROOT);
	const reader = readerOver(REPOSITORY_ROOT, workspaces);
	const expected: [string, string[]][] = [
		["apps/tv", ["apps/tv/src/chrome76.setup.ts"]],
		["packages/tv-player", ["packages/tv-player/src/chrome76.setup.ts"]],
		[
			"apps/web",
			[
				"packages/design-system/test-dom-storage.ts",
				"apps/web/test-stubs/setup.ts",
			],
		],
		[
			"packages/design-system",
			[
				"packages/design-system/vitest.setup.ts",
				"packages/design-system/test-dom-storage.ts",
			],
		],
	];
	test.each(expected)(
		"%s holds each of its setup files",
		(directory, files) => {
			const closure = configClosureOf(reader, directory);
			expect(closure).toBeDefined();
			for (const file of files) expect(closure).toContain(file);
		}
	);
});

describe("what a setup file imports", () => {
	const workspaces = discoverWorkspaces(REPOSITORY_ROOT);
	const reader = readerOver(REPOSITORY_ROOT, workspaces);

	test.each(["apps/tv", "packages/tv-player"])(
		"is in the closure of %s",
		(directory) => {
			expect(configClosureOf(reader, directory)).toContain(
				"packages/config-oxlint/chrome76.setup.ts"
			);
		}
	);

	test("leaves the web app's own components out of its closure", () => {
		expect(configClosureOf(reader, "apps/web")).not.toContain(
			"apps/web/src/modules/space/DoorSlot.tsx"
		);
	});

	test.each([
		["apps/tv", "apps/tv/src/api.test.ts"],
		["packages/tv-player", "packages/tv-player/src/assetRefs.test.ts"],
	])("%s hashes its setup file in every test", (directory, testFile) => {
		expect(testRootsOf(reader, testFile)?.roots).toContain(
			`${directory}/src/chrome76.setup.ts`
		);
	});
});

describe("a setup file named without ./ is in the closure, and one that names no file is not recordable", () => {
	test("a setup file named without ./ is in the closure", () => {
		const root = writeRepository(
			{
				"package.json": '{"name":"root","workspaces":["pkg"]}\n',
				"pkg/package.json": '{"name":"@t/pkg"}\n',
				"pkg/vitest.config.ts":
					'export default { test: { setupFiles: ["src/s.setup.ts"] } };\n',
				"pkg/src/s.setup.ts": "export const s = 1;\n",
				"pkg/src/a.test.ts": "export const a = 1;\n",
			},
			"setup-closure-"
		);
		const closure = configClosureOf(readerOver(root, [PACKAGE]), "pkg");
		expect(closure).toContain("pkg/src/s.setup.ts");
	});

	test("a setup file that names no file makes the package unrecordable", () => {
		const root = writeRepository(
			{
				"package.json": '{"name":"root","workspaces":["pkg"]}\n',
				"node_modules/.bun/x@1.0.0/package.json": '{"name":"x"}\n',
				"pkg/package.json": '{"name":"@t/pkg"}\n',
				"pkg/vitest.config.ts":
					'export default { test: { setupFiles: ["./missing.setup.ts"] } };\n',
				"pkg/src/a.test.ts": "export const a = 1;\n",
			},
			"setup-closure-"
		);
		const reader = readerOver(root, [PACKAGE]);
		expect(configClosureOf(reader, "pkg")).toBeUndefined();
		expect(testRootsOf(reader, "pkg/src/a.test.ts")).toBeUndefined();
	});

	test("an installed package named as a setup file is not a missing file", () => {
		const root = writeRepository(
			{
				"package.json": '{"name":"root","workspaces":["pkg"]}\n',
				"node_modules/@t/installed/package.json":
					'{"name":"@t/installed"}\n',
				"pkg/package.json": '{"name":"@t/pkg"}\n',
				"pkg/vitest.config.ts":
					'export default { test: { setupFiles: ["@t/installed/setup"] } };\n',
				"pkg/src/a.test.ts": "export const a = 1;\n",
			},
			"setup-closure-"
		);
		expect(
			configClosureOf(readerOver(root, [PACKAGE]), "pkg")
		).toBeDefined();
	});

	test("a change in a package whose config names no file runs the whole package", () => {
		const root = writeRepository(
			{
				"package.json": '{"name":"root","workspaces":["pkg"]}\n',
				"turbo.json": "{}\n",
				"pkg/package.json": '{"name":"@t/pkg"}\n',
				"pkg/vitest.config.ts":
					'export default { test: { setupFiles: ["./missing.setup.ts"] } };\n',
				"pkg/src/a.test.ts": "export const a = 1;\n",
			},
			"setup-closure-"
		);
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["pkg/src/a.test.ts"],
			deletedFiles: [],
			workspaces: [PACKAGE],
		});
		expect(plan.mode).toBe("planned");
		const entry = plan.packages.find((item) => item.pkgDir === "pkg");
		// Every test of the package is a candidate, and no record vouches for any of them.
		expect(entry?.files).toEqual(["src/a.test.ts"]);
	});
});

function closureOver(config: string): string[] | undefined {
	const root = writeRepository(
		{
			"package.json": '{"name":"root","workspaces":["pkg"]}\n',
			"pkg/package.json": '{"name":"@t/pkg"}\n',
			"pkg/vitest.config.ts": config,
			"pkg/shared.ts":
				'export const shared = { setupFiles: ["src/boot.ts"] };\n',
			"pkg/src/boot.ts": "export const b = 1;\n",
			"pkg/src/index.ts": "export const i = 1;\n",
			"pkg/src/a.test.ts": "export const a = 1;\n",
		},
		"setup-forms-"
	);
	return configClosureOf(readerOver(root, [PACKAGE]), "pkg");
}
describe("every form of a setup entry is read, or the package is not recordable", () => {
	test.each([
		[
			"one string",
			'export default { test: { setupFiles: "src/boot.ts" } };',
		],
		[
			"a test section in a constant",
			'const test = { setupFiles: ["src/boot.ts"] };\nexport default { test };',
		],
		[
			"a closing brace in a comment before the entry",
			'export default { test: {\n// }\nsetupFiles: ["src/boot.ts"] } };',
		],
	])("%s is read", (_form, config) => {
		expect(closureOver(`${config}\n`)).toContain("pkg/src/boot.ts");
	});

	test.each([
		[
			"a list in a constant",
			'const files = ["src/boot.ts"];\nexport default { test: { setupFiles: files } };',
		],
		[
			"a path that is put together",
			'const n = "boot.ts";\nexport default { test: { setupFiles: ["src/" + n] } };',
		],
		[
			"a setup list that an imported helper gives",
			'import { shared } from "./shared.ts";\nexport default { test: { ...shared } };',
		],
		[
			"the shorthand",
			'const setupFiles = ["src/boot.ts"];\nexport default { test: { setupFiles } };',
		],
		[
			"a choice between two files",
			'export default { test: { setupFiles: [process.env.CI ? "src/index.ts" : "src/boot.ts"] } };',
		],
	])("%s makes the package unrecordable", (_form, config) => {
		expect(closureOver(`${config}\n`)).toBeUndefined();
	});

	test("a directory named in the test section does not stand for its index file", () => {
		expect(
			closureOver('export default { test: { dir: "src" } };\n')
		).not.toContain("pkg/src/index.ts");
	});
});
