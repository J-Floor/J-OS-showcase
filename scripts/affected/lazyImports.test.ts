import { describe, expect, test } from "bun:test";
import { writeFileSync, rmSync } from "node:fs";
import path from "node:path";

import { buildGraph } from "./graph.ts";
import { createPassRecord } from "./passed.ts";
import { scanSource } from "./passedScan.ts";
import { writeRepository as writeRepositoryAt } from "./testRepository.ts";
import type { WorkspacePackage } from "./workspaces.ts";

const NOON = Date.parse("2026-12-20T12:00:00Z");
const RUNTIME = {
	bun: "1.4.2",
	node: "v24.0.0",
	platform: "linux",
	arch: "x64",
};
const PACKAGE: WorkspacePackage = {
	dir: "pkg",
	name: "@t/pkg",
	testScript: "vitest run",
	supportsFileArgs: true,
	exportsMap: new Map(),
	wildcardExports: [],
	workspaceDeps: new Set(),
};

const APP_TEST = "pkg/src/app.test.ts";
const ROUTES = "pkg/src/routes.ts";
const PAGE = "pkg/src/page.ts";
const HELPER = "pkg/src/helper.ts";
const DEEP = "pkg/src/deep.ts";
const BARREL = "pkg/src/index.ts";

/** A repository in which the test loads `routes.ts`, which loads `page.ts` with `import()`. */
function baseFiles(
	overrides: Record<string, string | null> = {}
): Record<string, string> {
	const files: Record<string, string> = {
		"package.json": '{"name":"root"}\n',
		"bun.lock": "lock v1\n",
		"turbo.json": "{}\n",
		"node_modules/.bun/pkg@1.0.0/package.json": "{}\n",
		"pkg/package.json": '{"name":"@t/pkg"}\n',
		"pkg/vitest.config.ts": "export default {};\n",
		[APP_TEST]:
			'import { routes } from "./routes.ts";\nexport const t = routes;\n',
		[ROUTES]: 'export const routes = () => import("./page.ts");\n',
		[PAGE]: 'import { helper } from "./helper.ts";\nexport const page = () => helper;\n',
		[HELPER]: "export const helper = 1;\n",
	};
	const merged = { ...files, ...overrides };
	return Object.fromEntries(
		Object.entries(merged).filter(([, content]) => content !== null)
	) as Record<string, string>;
}

function writeRepository(overrides: Record<string, string | null> = {}) {
	return writeRepositoryAt(baseFiles(overrides), "jos-lazy-imports-");
}

function recorderOver(root: string) {
	const graph = buildGraph(root, [PACKAGE]);
	return createPassRecord({
		repositoryRoot: root,
		dependencies: graph.dependencies,
		globDependencies: graph.globDependencies,
		onDemandDependencies: graph.onDemandDependencies,
		workspaces: [PACKAGE],
		barrels: graph.barrels,
		broadDependencies: graph.broadDependencies,
		mockCandidates: graph.mockCandidates,
		directory: path.join(root, ".store"),
		environment: {},
		runtime: RUNTIME,
		now: () => NOON,
	});
}

/** One pass of the app test, recorded with the files its run listed (undefined: a plain run). */
function passWith(root: string, ranFiles: string[] | undefined): void {
	const recorder = recorderOver(root);
	recorder.snapshot([APP_TEST]);
	recorder.record([{ testFile: APP_TEST, ranFiles }]);
}

function hasPassed(root: string): boolean {
	return recorderOver(root).hasPassed(APP_TEST);
}

function edit(root: string, file: string, content: string): void {
	writeFileSync(path.join(root, file), content);
}

describe("the graph: an on-demand import is a glob edge", () => {
	test("a dynamic import of a page is in globDependencies, not in dependencies", () => {
		const root = writeRepository();
		const graph = buildGraph(root, [PACKAGE]);
		expect(graph.dependencies.get(ROUTES)?.has(PAGE) ?? false).toBe(false);
		expect(graph.globDependencies.get(ROUTES)?.has(PAGE)).toBe(true);
		expect(graph.onDemandDependencies.get(ROUTES)?.has(PAGE)).toBe(true);
	});

	test("dependents still has the edge, and the broad graph keeps it", () => {
		const root = writeRepository();
		const graph = buildGraph(root, [PACKAGE]);
		expect(graph.dependents.get(PAGE)?.has(ROUTES)).toBe(true);
		expect(graph.broadDependencies.get(ROUTES)?.has(PAGE)).toBe(true);
		expect(graph.fallbackDependents.get(PAGE)?.has(ROUTES)).toBe(true);
	});

	test("the same path imported statically as well is static", () => {
		const root = writeRepository({
			[ROUTES]:
				'import { helper } from "./page.ts";\nexport const routes = () => import("./page.ts");\nexport const r = helper;\n',
		});
		const graph = buildGraph(root, [PACKAGE]);
		expect(graph.dependencies.get(ROUTES)?.has(PAGE)).toBe(true);
		expect(graph.onDemandDependencies.get(ROUTES)?.has(PAGE) ?? false).toBe(
			false
		);
	});

	test("a dynamic import in a test file is static", () => {
		const root = writeRepository({
			[APP_TEST]:
				'export const load = () => import("./page.ts");\nexport const t = 1;\n',
		});
		const graph = buildGraph(root, [PACKAGE]);
		expect(graph.dependencies.get(APP_TEST)?.has(PAGE)).toBe(true);
		expect(graph.onDemandDependencies.get(APP_TEST) ?? new Set()).toEqual(
			new Set()
		);
	});

	test("a dynamic import of a barrel stays static", () => {
		const root = writeRepository({
			[BARREL]: 'export { helper } from "./helper.ts";\n',
			[ROUTES]: 'export const routes = () => import("./index.ts");\n',
		});
		const graph = buildGraph(root, [PACKAGE]);
		expect(graph.dependencies.get(ROUTES)?.has(BARREL)).toBe(true);
		expect(
			graph.onDemandDependencies.get(ROUTES)?.has(BARREL) ?? false
		).toBe(false);
	});

	test("a type import is not an on-demand edge", () => {
		const root = writeRepository({
			[ROUTES]:
				'export type Page = import("./page.ts").Page;\nexport const r = 1;\n',
		});
		const graph = buildGraph(root, [PACKAGE]);
		expect(graph.dependencies.get(ROUTES)?.has(PAGE) ?? false).toBe(false);
		expect(graph.globDependencies.get(ROUTES)?.has(PAGE) ?? false).toBe(
			false
		);
	});

	test.each(["./page", "./page.js", "./page.ts#a"])(
		"a path that does not name the file exactly is static: %s",
		(specifier) => {
			const root = writeRepository({
				[ROUTES]: `export const routes = () => import("${specifier}");\n`,
			});
			const graph = buildGraph(root, [PACKAGE]);
			expect(graph.onDemandDependencies.get(ROUTES)).toBeUndefined();
		}
	);

	test("a computed path is still a hazard", () => {
		const scan = scanSource(
			"export const load = (name: string) => import(name);\n",
			ROUTES
		);
		expect(scan.hazards.length).toBeGreaterThan(0);
	});
});

describe("a listed pass that did not load the page keeps its pass", () => {
	test("an edit of the page and of its helper keeps the pass", () => {
		const root = writeRepository();
		passWith(root, [ROUTES]);
		edit(
			root,
			PAGE,
			'import { helper } from "./helper.ts";\nexport const page = () => helper + 1;\n'
		);
		expect(hasPassed(root)).toBe(true);
		edit(root, HELPER, "export const helper = 2;\n");
		expect(hasPassed(root)).toBe(true);
	});
});

describe("a listed pass that loaded the page ends with an edit of it", () => {
	test("an edit of the page ends the pass", () => {
		const root = writeRepository();
		passWith(root, [ROUTES, PAGE]);
		edit(root, PAGE, "export const page = () => 2;\n");
		expect(hasPassed(root)).toBe(false);
	});

	test("an edit of a file only the page imports ends the pass", () => {
		const root = writeRepository();
		passWith(root, [ROUTES, PAGE]);
		edit(root, HELPER, "export const helper = 2;\n");
		expect(hasPassed(root)).toBe(false);
	});
});

describe("a page that holds only constants", () => {
	test("always counts as used: the run cannot list it", () => {
		const root = writeRepository({
			[PAGE]: "export const page = 1;\n",
		});
		passWith(root, [ROUTES]);
		expect(hasPassed(root)).toBe(true);
		edit(root, PAGE, "export const page = 2;\n");
		expect(hasPassed(root)).toBe(false);
	});

	test.each([
		["a type", "export type F = () => void;\n"],
		["a comment", "// (a) => b\n"],
		["a string", 'export const text = "a => b";\n'],
		["a key named class", 'export const props = { class: "a" };\n'],
	])("also when function syntax occurs in %s", (_label, extra) => {
		const root = writeRepository({
			[PAGE]: `${extra}export const page = 1;\n`,
		});
		passWith(root, [ROUTES]);
		edit(root, PAGE, `${extra}export const page = 2;\n`);
		expect(hasPassed(root)).toBe(false);
	});
});

describe("the page is not listed, but a file only the page imports is", () => {
	test("an edit of the page ends the pass", () => {
		const root = writeRepository();
		passWith(root, [ROUTES, HELPER]);
		edit(root, PAGE, "export const page = () => 2;\n");
		expect(hasPassed(root)).toBe(false);
	});
});

describe("a page reached from inside another page", () => {
	const nested = {
		[ROUTES]: 'export const routes = () => import("./page.ts");\n',
		[PAGE]: 'export const page = () => import("./deep.ts");\n',
		[DEEP]: "export const deep = () => 1;\n",
	};

	test("used: an edit of the inner page ends the pass", () => {
		const root = writeRepository({ ...nested, [HELPER]: null });
		passWith(root, [ROUTES, PAGE, DEEP]);
		edit(root, DEEP, "export const deep = () => 2;\n");
		expect(hasPassed(root)).toBe(false);
	});

	test("not used: an edit of either page keeps the pass", () => {
		const root = writeRepository({ ...nested, [HELPER]: null });
		passWith(root, [ROUTES]);
		edit(
			root,
			PAGE,
			'export const page = () => import("./deep.ts");\n// x\n'
		);
		expect(hasPassed(root)).toBe(true);
		edit(root, DEEP, "export const deep = () => 2;\n");
		expect(hasPassed(root)).toBe(true);
	});
});

describe("a file that the page and the test import statically", () => {
	test("an edit ends the pass when the page is listed", () => {
		const root = writeRepository({
			[APP_TEST]:
				'import { routes } from "./routes.ts";\nimport { helper } from "./helper.ts";\nexport const t = [routes, helper];\n',
		});
		passWith(root, [ROUTES]);
		edit(root, HELPER, "export const helper = 2;\n");
		expect(hasPassed(root)).toBe(false);
	});

	test("an edit ends the pass when neither the page nor the helper is listed", () => {
		const root = writeRepository({
			[APP_TEST]:
				'import { routes } from "./routes.ts";\nimport { helper } from "./helper.ts";\nexport const t = [routes, helper];\n',
			[ROUTES]:
				'import { helper } from "./helper.ts";\nexport const routes = () => import("./page.ts");\nexport const r = helper;\n',
		});
		passWith(root, [ROUTES]);
		edit(root, HELPER, "export const helper = 2;\n");
		expect(hasPassed(root)).toBe(false);
	});
});

describe("a literal of the page outside its import() call", () => {
	test("an array that names the page keeps it static: an edit ends the pass", () => {
		const root = writeRepository({
			[ROUTES]:
				'export const routes = () => import("./page.ts");\nexport const names = ["./page.ts"];\n',
		});
		passWith(root, [ROUTES]);
		edit(root, PAGE, "export const page = () => 2;\n");
		expect(hasPassed(root)).toBe(false);
	});
});

describe("a hazard in a page the run did not load", () => {
	test("the test is not recorded, as when the page was static", () => {
		const root = writeRepository({
			[PAGE]: "export const page = () => process;\nexport const env = process.env;\n",
		});
		passWith(root, [ROUTES]);
		expect(hasPassed(root)).toBe(false);
	});
});

describe("a plain pass", () => {
	test("an edit of the page ends the pass", () => {
		const root = writeRepository();
		passWith(root, undefined);
		edit(root, PAGE, "export const page = () => 2;\n");
		expect(hasPassed(root)).toBe(false);
	});
});

describe("a deleted page", () => {
	test("ends the pass of a test that used it, and planning does not crash", () => {
		const root = writeRepository();
		passWith(root, [ROUTES, PAGE]);
		rmSync(path.join(root, PAGE));
		expect(() => buildGraph(root, [PACKAGE])).not.toThrow();
		expect(hasPassed(root)).toBe(false);
	});
});

describe("a module that the run lists although none of its functions ran", () => {
	test("is held with its top level: an edit of a permission gate there ends the pass", () => {
		const gated =
			'export const list = gate("Events", () => load());\nexport const page = () => 1;\n';
		const root = writeRepository({ [PAGE]: gated });
		passWith(root, [ROUTES, PAGE]);
		expect(hasPassed(root)).toBe(true);
		edit(root, PAGE, gated.replace("Events", "Community"));
		expect(hasPassed(root)).toBe(false);
	});
});
