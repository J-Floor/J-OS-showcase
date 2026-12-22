import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { buildGraph } from "./graph.ts";
import { createPassRecord } from "./passed.ts";
import { collectGitChanges, planAffectedTests } from "./plan.ts";
import { writeRepository } from "./testRepository.ts";
import { discoverWorkspaces } from "./workspaces.ts";

/** It reads the whole repository: seconds on a busy machine. */
const REAL_GRAPH_TIMEOUT_MS = 60_000;

function createFixtureRepository(files: Record<string, string>): string {
	return writeRepository(files, "jos-affected-tests-");
}

function baseFixture(): Record<string, string> {
	return {
		"node_modules/.bun/ui@1.0.0/package.json": "{}\n",
		"packages/ui/package.json": JSON.stringify({
			name: "@test/ui",
			exports: { ".": "./src/index.ts" },
			scripts: { test: "vitest run" },
		}),
		"packages/ui/src/tokens.scss": "$color: red;\n",
		"packages/ui/src/Button.scss":
			'@use "./tokens";\n.btn { color: tokens.$color; }\n',
		"packages/ui/src/Button.tsx":
			'import "./Button.scss";\nexport const Button = () => null;\n',
		"packages/ui/src/Button.test.tsx":
			'import { Button } from "./Button";\nexport { Button };\n',
		"packages/ui/src/Other.tsx": "export const Other = () => null;\n",
		"packages/ui/src/Other.test.tsx":
			'import { Other } from "./Other";\nexport { Other };\n',
		"packages/ui/src/index.ts":
			'export { Button } from "./Button";\nexport { Other } from "./Other";\n',
		"apps/web/package.json": JSON.stringify({
			name: "@test/web",
			dependencies: { "@test/ui": "workspace:*" },
			scripts: { test: "turbo-test" },
		}),
		"apps/web/src/leaf.ts": "export const value = 1;\n",
		"apps/web/src/mid.ts":
			'import { value } from "./leaf";\nexport const doubled = value * 2;\n',
		"apps/web/src/top.test.ts":
			'import { doubled } from "./mid";\nexport { doubled };\n',
		"apps/web/src/mocked.test.ts": 'vi.mock("./leaf");\n',
		"apps/web/src/page.tsx":
			'import { Button } from "@test/ui";\nexport { Button };\n',
		"apps/web/src/page.test.tsx":
			'import { Button } from "./page";\nexport { Button };\n',
		"apps/web/src/unrelated.test.ts": "export const ok = true;\n",
		"apps/web/convex/door.ts": "export const open = () => true;\n",
		"apps/web/convex/door.test.ts":
			'const modules = import.meta.glob("./**/*.*s");\nexport { modules };\n',
		"apps/web/convex/other.test.ts":
			'const modules = import.meta.glob("/convex/**/*.*s");\nexport { modules };\n',
		"packages/bun-pkg/package.json": JSON.stringify({
			name: "@test/bun-pkg",
			scripts: { test: "bun test" },
		}),
		"packages/bun-pkg/src/a.ts": "export const a = 1;\n",
		"packages/bun-pkg/src/a.test.ts":
			'import { a } from "./a";\nexport { a };\n',
	};
}

describe("planAffectedTests", () => {
	test("traces transitive imports and vi.mock without pulling unrelated tests", () => {
		const root = createFixtureRepository(baseFixture());
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["apps/web/src/leaf.ts"],
			deletedFiles: [],
		});
		expect(plan.mode).toBe("planned");
		expect(plan.packages).toEqual([
			{
				pkgDir: "apps/web",
				pkgName: "@test/web",
				mode: "files",
				reason: "2 transitively affected test file(s)",
				files: ["src/mocked.test.ts", "src/top.test.ts"],
			},
		]);
	});

	test("traces SCSS @use and cross-workspace barrel imports", () => {
		const root = createFixtureRepository(baseFixture());
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["packages/ui/src/tokens.scss"],
			deletedFiles: [],
		});
		expect(plan.mode).toBe("planned");
		expect(plan.packages).toEqual([
			{
				pkgDir: "apps/web",
				pkgName: "@test/web",
				mode: "files",
				reason: "1 transitively affected test file(s)",
				files: ["src/page.test.tsx"],
			},
			{
				pkgDir: "packages/ui",
				pkgName: "@test/ui",
				mode: "files",
				reason: "1 transitively affected test file(s)",
				files: ["src/Button.test.tsx"],
			},
		]);
	});

	test("traces Vite import.meta.glob for convex tests without pulling frontend tests", () => {
		const root = createFixtureRepository(baseFixture());
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["apps/web/convex/door.ts"],
			deletedFiles: [],
		});
		expect(plan.mode).toBe("planned");
		expect(plan.packages).toEqual([
			{
				pkgDir: "apps/web",
				pkgName: "@test/web",
				mode: "files",
				reason: "2 transitively affected test file(s)",
				files: ["convex/door.test.ts", "convex/other.test.ts"],
			},
		]);
	});

	test("falls back to full package suite on config/setup/schema/deletion changes", () => {
		const root = createFixtureRepository(baseFixture());
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["apps/web/convex/schema.ts"],
			deletedFiles: [],
		});
		expect(plan.mode).toBe("planned");
		expect(plan.packages).toEqual([
			{
				pkgDir: "apps/web",
				pkgName: "@test/web",
				mode: "files",
				reason: "package config/setup changed (apps/web/convex/schema.ts)",
				files: [
					"convex/door.test.ts",
					"convex/other.test.ts",
					"src/mocked.test.ts",
					"src/page.test.tsx",
					"src/top.test.ts",
					"src/unrelated.test.ts",
				],
			},
		]);
		expect(plan.untrustedPackageDirs).toEqual([]);
	});

	test("falls back to full suite for bun-test packages and root infrastructure changes", () => {
		const root = createFixtureRepository(baseFixture());
		const bunPlan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["packages/bun-pkg/src/a.ts"],
			deletedFiles: [],
		});
		expect(bunPlan.mode).toBe("planned");
		expect(bunPlan.packages[0]?.mode).toBe("full");

		const rootPlan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["bun.lock"],
			deletedFiles: [],
		});
		expect(rootPlan.mode).toBe("fallback-all");
		expect(
			rootPlan.packages.map((item) => [item.pkgDir, item.mode])
		).toEqual([
			["apps/web", "files"],
			["packages/bun-pkg", "full"],
			["packages/ui", "files"],
		]);
		expect(rootPlan.untrustedPackageDirs).toEqual([]);
	});

	test("ignores doc-only edits and flags scripts changes", () => {
		const root = createFixtureRepository(baseFixture());
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["apps/web/AGENTS.md", "scripts/check-affected.ts"],
			deletedFiles: [],
		});
		expect(plan.mode).toBe("planned");
		expect(plan.packages).toEqual([]);
	});

	test(
		"works cleanly on the real J-OS workspace graph",
		() => {
			const repositoryRoot = path.resolve(import.meta.dir, "../..");
			const plan = planAffectedTests({
				repoRoot: repositoryRoot,
				changedFiles: ["apps/web/convex/door.ts"],
				deletedFiles: [],
			});
			expect(plan.mode).toBe("planned");
			const webPlan = plan.packages.find(
				(packagePlan) => packagePlan.pkgName === "@j-os/web"
			);
			expect(webPlan).toBeDefined();
			if (webPlan?.mode !== "files") return;
			expect(webPlan.files).toContain("convex/door.test.ts");
			expect(webPlan.files.length).toBeLessThan(200);
		},
		REAL_GRAPH_TIMEOUT_MS
	);
});

function barrelFixture(): Record<string, string> {
	return {
		"packages/lib/package.json": JSON.stringify({
			name: "@test/lib",
			exports: { ".": "./src/index.ts" },
			scripts: { test: "vitest run" },
		}),
		"packages/lib/src/index.ts":
			'export { Button } from "./Button";\nexport { Other } from "./nested";\nexport { Solo } from "./Solo";\n',
		"packages/lib/src/Button.tsx":
			"export const Button = () => null;\nexport const Icon = () => null;\n",
		"packages/lib/src/Button.test.tsx":
			'import { Button } from "./Button";\nexport { Button };\n',
		"packages/lib/src/Other.tsx": "export const Other = () => null;\n",
		"packages/lib/src/Other.test.tsx":
			'import { Other } from "./Other";\nexport { Other };\n',
		"packages/lib/src/Solo.tsx": "export const Solo = () => null;\n",
		"packages/lib/src/nested/index.ts":
			'export { Other } from "../Other";\n',
		"packages/lib/src/all.ts": 'export * from "./Other";\n',
		"packages/lib/src/mixed.ts":
			'export { Other } from "./Other";\nexport const extra = 1;\n',
		"apps/web/package.json": JSON.stringify({
			name: "@test/web",
			dependencies: { "@test/lib": "workspace:*" },
			scripts: { test: "turbo-test" },
		}),
		"apps/web/src/usesButton.ts":
			'import { Button } from "@test/lib";\nexport { Button };\n',
		"apps/web/src/usesButton.test.ts":
			'import { Button } from "./usesButton";\nexport { Button };\n',
		"apps/web/src/usesOther.ts":
			'import { Other as Renamed } from "@test/lib";\nexport { Renamed };\n',
		"apps/web/src/usesOther.test.ts":
			'import { Renamed } from "./usesOther";\nexport { Renamed };\n',
		"apps/web/src/usesNamespace.ts":
			'import * as lib from "@test/lib";\nexport { lib };\n',
		"apps/web/src/usesNamespace.test.ts":
			'import { lib } from "./usesNamespace";\nexport { lib };\n',
		"apps/web/src/usesUnknown.ts":
			'import { Missing } from "@test/lib";\nexport { Missing };\n',
		"apps/web/src/usesUnknown.test.ts":
			'import { Missing } from "./usesUnknown";\nexport { Missing };\n',
		"apps/web/src/usesType.ts":
			'import type { Button } from "@test/lib";\nexport type Kind = Button;\n',
		"apps/web/src/usesType.test.ts":
			'import type { Kind } from "./usesType";\nexport type { Kind };\n',
		"apps/web/src/usesAll.ts":
			'import { Other } from "@test/lib/src/all";\nexport { Other };\n',
		"apps/web/src/usesAll.test.ts":
			'import { Other } from "./usesAll";\nexport { Other };\n',
		"apps/web/src/usesMixed.ts":
			'import { extra } from "@test/lib/src/mixed";\nexport { extra };\n',
		"apps/web/src/usesMixed.test.ts":
			'import { extra } from "./usesMixed";\nexport { extra };\n',
	};
}

function testFilesOf(plan: ReturnType<typeof planAffectedTests>): string[] {
	if (plan.mode !== "planned") return ["fallback-all"];
	return plan.packages
		.flatMap((workspacePlan) =>
			workspacePlan.mode === "files"
				? workspacePlan.files.map(
						(file) => `${workspacePlan.pkgDir}/${file}`
					)
				: [`${workspacePlan.pkgDir} (full)`]
		)
		.sort();
}

function planForBarrelChange(changedFile: string): string[] {
	const root = createFixtureRepository(barrelFixture());
	return testFilesOf(
		planAffectedTests({
			repoRoot: root,
			changedFiles: [changedFile],
			deletedFiles: [],
		})
	);
}

const BARREL_CASES = [
	{
		title: "a named import reaches only the file that defines the name",
		changedFile: "packages/lib/src/Button.tsx",
		included: ["apps/web/src/usesButton.test.ts"],
		excluded: ["apps/web/src/usesOther.test.ts"],
	},
	{
		title: "a renamed import and a barrel of a barrel are followed to the definition",
		changedFile: "packages/lib/src/Other.tsx",
		included: ["apps/web/src/usesOther.test.ts"],
		excluded: ["apps/web/src/usesButton.test.ts"],
	},
	{
		title: "a namespace import keeps the edge to the whole barrel",
		changedFile: "packages/lib/src/Other.tsx",
		included: ["apps/web/src/usesNamespace.test.ts"],
		excluded: [],
	},
	{
		title: "a name that the barrel does not export keeps the edge to the whole barrel",
		changedFile: "packages/lib/src/Other.tsx",
		included: ["apps/web/src/usesUnknown.test.ts"],
		excluded: [],
	},
	{
		title: "export * keeps the edge to the whole file",
		changedFile: "packages/lib/src/Other.tsx",
		included: ["apps/web/src/usesAll.test.ts"],
		excluded: [],
	},
	{
		title: "a barrel with code of its own is an ordinary file",
		changedFile: "packages/lib/src/Other.tsx",
		included: ["apps/web/src/usesMixed.test.ts"],
		excluded: [],
	},
	{
		title: "a type-only import has no runtime edge, as before",
		changedFile: "packages/lib/src/Button.tsx",
		included: [],
		excluded: ["apps/web/src/usesType.test.ts"],
	},
	{
		title: "a changed barrel also walks the fallback graph through named imports",
		changedFile: "packages/lib/src/index.ts",
		included: [
			"apps/web/src/usesNamespace.test.ts",
			"apps/web/src/usesButton.test.ts",
			"apps/web/src/usesOther.test.ts",
		],
		excluded: [],
	},
];

describe("barrel edges", () => {
	test.each(BARREL_CASES)("$title", ({ changedFile, included, excluded }) => {
		const files = planForBarrelChange(changedFile);
		for (const file of included) expect(files).toContain(file);
		for (const file of excluded) expect(files).not.toContain(file);
	});
});

const GLOB_FIXTURE: Record<string, string> = {
	"apps/web/package.json": JSON.stringify({
		name: "@test/web",
		scripts: { test: "turbo-test" },
	}),
	"apps/web/convex/a.ts": "export const a = 1;\n",
	"apps/web/convex/b.ts": "export const b = 2;\n",
	"apps/web/convex/glob.test.ts":
		'const modules = import.meta.glob("./**/*.*s");\nexport { modules };\n',
	"apps/web/assets/logo.png": "not code\n",
	"scripts/affected/one.test.ts": 'import "./one.ts";\n',
	"scripts/affected/one.ts": "export const one = 1;\n",
};

describe("pass record inputs to the planner", () => {
	test("a change reaching a test only through a glob module selects the test", () => {
		const root = createFixtureRepository(GLOB_FIXTURE);
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["apps/web/convex/a.ts"],
			deletedFiles: [],
		});
		expect(plan.packages.map((item) => item.files)).toEqual([
			["convex/glob.test.ts"],
		]);
	});

	test("an untracked asset makes its package a candidate list the record may not vouch for", () => {
		const root = createFixtureRepository(GLOB_FIXTURE);
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["apps/web/assets/logo.png"],
			deletedFiles: [],
		});
		expect(plan.untrustedPackageDirs).toEqual(["apps/web"]);
		expect(plan.packages).toEqual([
			{
				pkgDir: "apps/web",
				pkgName: "@test/web",
				mode: "files",
				reason: "untracked asset changed (apps/web/assets/logo.png)",
				files: ["convex/glob.test.ts"],
			},
		]);
	});

	test("scripts changes list the scripts' own test files", () => {
		const root = createFixtureRepository(GLOB_FIXTURE);
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["scripts/affected/one.ts"],
			deletedFiles: [],
		});
		expect(plan.scriptTests).toEqual(["scripts/affected/one.test.ts"]);
	});
});

const CONVEX_TEST = [
	'import { convexTest } from "convex-test";',
	'const modules = import.meta.glob("./*.ts");',
	"export const backend = convexTest(schema, modules);",
	"",
].join("\n");
const CONVEX_GLOB_TEST = "apps/web/convex/glob.test.ts";
const CONVEX_OTHER_TEST = "apps/web/convex/other.test.ts";
const CONVEX_A = "apps/web/convex/a.ts";
const CONVEX_B = "apps/web/convex/b.ts";
const RECORD_RUNTIME = {
	bun: "1.4.2",
	node: "v24.0.0",
	platform: "linux",
	arch: "x64",
};
const RECORD_NOON = Date.parse("2026-12-20T12:00:00Z");

const BACKEND_FIXTURE: Record<string, string> = {
	"node_modules/.bun/web@1.0.0/package.json": "{}\n",
	"apps/web/package.json": JSON.stringify({
		name: "@test/web",
		scripts: { test: "turbo-test" },
	}),
	[CONVEX_A]: "export const a = 1;\n",
	[CONVEX_B]: "export const b = 2;\n",
	[CONVEX_GLOB_TEST]: CONVEX_TEST,
	[CONVEX_OTHER_TEST]: CONVEX_TEST,
};

/** A pass record in a checkout, over that checkout's graph, stored in `directory`. */
function recordAt(root: string, directory: string) {
	const workspaces = discoverWorkspaces(root);
	const graph = buildGraph(root, workspaces);
	return createPassRecord({
		repositoryRoot: root,
		dependencies: graph.dependencies,
		globDependencies: graph.globDependencies,
		workspaces,
		barrels: graph.barrels,
		broadDependencies: graph.broadDependencies,
		mockCandidates: graph.mockCandidates,
		directory,
		environment: {},
		runtime: RECORD_RUNTIME,
		now: () => RECORD_NOON,
	});
}

describe("a pass record shared by two worktrees", () => {
	test("an older branch's pass that lists another glob module does not drop a test from the plan", () => {
		const store = createFixtureRepository({ "store.txt": "" });
		const older = createFixtureRepository({
			...BACKEND_FIXTURE,
			[CONVEX_GLOB_TEST]: `${CONVEX_TEST}// older branch\n`,
		});
		const olderRecord = recordAt(older, store);
		olderRecord.snapshot([CONVEX_GLOB_TEST]);
		olderRecord.record([
			{ testFile: CONVEX_GLOB_TEST, ranFiles: [CONVEX_A] },
		]);

		const here = createFixtureRepository(BACKEND_FIXTURE);
		const hereRecord = recordAt(here, store);
		const plan = planAffectedTests({
			repoRoot: here,
			changedFiles: [CONVEX_B],
			deletedFiles: [],
		});
		expect(plan.packages.map((item) => item.files)).toEqual([
			["convex/glob.test.ts", "convex/other.test.ts"],
		]);
		expect(hereRecord.hasPassed(CONVEX_GLOB_TEST)).toBe(false);
	});

	test("after one full pass, an edit of one backend module runs only the tests that used it", () => {
		const store = createFixtureRepository({ "store.txt": "" });
		const root = createFixtureRepository(BACKEND_FIXTURE);
		const record = recordAt(root, store);
		record.snapshot([CONVEX_GLOB_TEST, CONVEX_OTHER_TEST]);
		record.record([
			{ testFile: CONVEX_GLOB_TEST, ranFiles: [CONVEX_A] },
			{ testFile: CONVEX_OTHER_TEST, ranFiles: [CONVEX_B] },
		]);
		writeFileSync(path.join(root, CONVEX_A), "export const a = 9;\n");

		// A fresh record, as a new run reads it after the edit.
		const today = recordAt(root, store);
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: [CONVEX_A],
			deletedFiles: [],
		});
		const candidates = plan.packages.flatMap((item) => item.files);
		expect(candidates).toEqual([
			"convex/glob.test.ts",
			"convex/other.test.ts",
		]);
		const ran = candidates.filter(
			(file) => !today.hasPassed(`apps/web/${file}`)
		);
		expect(ran).toEqual(["convex/glob.test.ts"]);
	});
});

describe("root triggers come from turbo.json's globalDependencies", () => {
	test("a file that turbo.json lists as a global dependency is a root trigger", () => {
		const root = createFixtureRepository({
			...baseFixture(),
			"turbo.json": JSON.stringify({
				globalDependencies: ["shared-config/**"],
			}),
			"shared-config/limits.json": "{}\n",
		});
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["shared-config/limits.json"],
			deletedFiles: [],
		});
		expect(plan.mode).toBe("fallback-all");
	});

	test("the root bunfig.toml is a root trigger when turbo.json lists it", () => {
		const root = createFixtureRepository({
			...baseFixture(),
			"turbo.json": JSON.stringify({
				globalDependencies: ["bunfig.toml"],
			}),
			"bunfig.toml": "[test]\n",
		});
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["bunfig.toml"],
			deletedFiles: [],
		});
		expect(plan.mode).toBe("fallback-all");
	});
});

describe("a rename is a deletion of the old path and an addition of the new one", () => {
	test("a committed rename lists the old path as deleted, so the test that imports it is selected", () => {
		const root = createFixtureRepository({
			"packages/ui/package.json": JSON.stringify({
				name: "@test/ui",
				exports: { ".": "./src/Knob.ts" },
				scripts: { test: "vitest run" },
			}),
			"packages/ui/src/Button.ts": "export const button = 1;\n",
			"packages/ui/src/Button.test.ts":
				'import { button } from "./Button";\nexport { button };\n',
		});
		function gitInRoot(args: string[]) {
			return spawnSync(Bun.which("git") ?? "/usr/bin/git", [
				"-C",
				root,
				"-c",
				"user.name=test",
				"-c",
				"user.email=test@example.com",
				"-c",
				"commit.gpgsign=false",
				...args,
			]);
		}
		gitInRoot(["init", "-q"]);
		gitInRoot(["add", "-A"]);
		gitInRoot(["commit", "-q", "-m", "base"]);
		gitInRoot([
			"mv",
			"packages/ui/src/Button.ts",
			"packages/ui/src/Knob.ts",
		]);
		gitInRoot(["commit", "-q", "-m", "rename"]);

		const changes = collectGitChanges(root, "HEAD~1");
		if (!changes.ok) throw new Error(changes.reason);
		expect(changes.deletedFiles).toContain("packages/ui/src/Button.ts");
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: changes.changedFiles,
			deletedFiles: changes.deletedFiles,
		});
		expect(plan.packages.flatMap((item) => item.files)).toContain(
			"src/Button.test.ts"
		);
	});
});

describe("scripts are part of the import graph", () => {
	const SCRIPT_FIXTURE: Record<string, string> = {
		"node_modules/.bun/ui@1.0.0/package.json": "{}\n",
		"packages/ui/package.json": JSON.stringify({
			name: "@test/ui",
			exports: { ".": "./src/index.ts" },
			scripts: { test: "vitest run" },
		}),
		"packages/ui/src/index.ts": "export const ui = 1;\n",
		"scripts/result.ts": 'import { ui } from "@test/ui";\nexport { ui };\n',
		"scripts/result.test.ts":
			'import { ui } from "./result";\nexport { ui };\n',
	};

	test("a workspace import in a script is an edge of the graph", () => {
		const root = createFixtureRepository(SCRIPT_FIXTURE);
		const graph = buildGraph(root, discoverWorkspaces(root));
		expect(graph.dependencies.get("scripts/result.ts")).toContain(
			"packages/ui/src/index.ts"
		);
	});

	test("a package change selects the script tests that import it", () => {
		const root = createFixtureRepository({
			...SCRIPT_FIXTURE,
			"scripts/other.test.ts": "export const other = 1;\n",
		});
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["packages/ui/src/index.ts"],
			deletedFiles: [],
		});
		expect(plan.scriptTests).toEqual(["scripts/result.test.ts"]);
	});
});

describe("a __mocks__ sibling is an input of every test that mocks its module", () => {
	test("an edited sibling of a mocked module selects the test that mocks it", () => {
		const root = createFixtureRepository({
			...baseFixture(),
			"apps/web/src/__mocks__/leaf.ts": "export const value = 2;\n",
		});
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["apps/web/src/__mocks__/leaf.ts"],
			deletedFiles: [],
		});
		expect(plan.packages.map((item) => item.files)).toEqual([
			["src/mocked.test.ts"],
		]);
	});

	test("a new sibling of a mocked module selects the test that mocks it", () => {
		const root = createFixtureRepository(baseFixture());
		mkdirSync(path.join(root, "apps/web/src/__mocks__"));
		writeFileSync(
			path.join(root, "apps/web/src/__mocks__/leaf.ts"),
			"export const value = 2;\n"
		);
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["apps/web/src/__mocks__/leaf.ts"],
			deletedFiles: [],
		});
		expect(plan.packages.map((item) => item.files)).toEqual([
			["src/mocked.test.ts"],
		]);
	});

	test("a deleted sibling marks its package, so the test that mocks it runs", () => {
		const root = createFixtureRepository(baseFixture());
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: [],
			deletedFiles: ["apps/web/src/__mocks__/leaf.ts"],
		});
		expect(plan.packages.map((item) => item.pkgDir)).toContain("apps/web");
	});

	test("a root __mocks__ file of a mocked package selects the test that mocks the package", () => {
		const root = createFixtureRepository({
			...baseFixture(),
			"apps/web/src/pkgmock.test.ts": 'vi.mock("@test/ui");\n',
			"apps/web/__mocks__/@test/ui.ts": "export const Button = 1;\n",
		});
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["apps/web/__mocks__/@test/ui.ts"],
			deletedFiles: [],
		});
		expect(plan.packages.map((item) => item.files)).toEqual([
			["src/pkgmock.test.ts"],
		]);
	});
});

describe("a script test that imports a package is selected when the package is full or loses a file", () => {
	const SCRIPT_TEST = "scripts/result.test.ts";
	const PACKAGE_FILES: Record<string, string> = {
		"packages/ui/package.json": JSON.stringify({
			name: "@test/ui",
			exports: { ".": "./src/index.ts" },
			scripts: { test: "vitest run" },
		}),
		"packages/ui/src/index.ts": "export const ui = 1;\n",
		"scripts/result.ts": 'import { ui } from "@test/ui";\nexport { ui };\n',
		[SCRIPT_TEST]: 'import { ui } from "./result";\nexport { ui };\n',
		"scripts/unrelated.test.ts": "export const other = 1;\n",
	};

	test("a deleted file of the imported package selects the script test", () => {
		const root = createFixtureRepository(PACKAGE_FILES);
		rmSync(path.join(root, "packages/ui/src/index.ts"));
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: [],
			deletedFiles: ["packages/ui/src/index.ts"],
		});
		expect(plan.scriptTests).toEqual([SCRIPT_TEST]);
	});

	test("a changed manifest of the imported package (full package) selects the script test", () => {
		const root = createFixtureRepository(PACKAGE_FILES);
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["packages/ui/package.json"],
			deletedFiles: [],
		});
		expect(plan.scriptTests).toEqual([SCRIPT_TEST]);
	});

	test("a script test that imports no changed package is not selected by a deletion elsewhere", () => {
		const root = createFixtureRepository(PACKAGE_FILES);
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: [],
			deletedFiles: ["apps/none/src/gone.ts"],
		});
		expect(plan.scriptTests).toEqual([]);
	});
});

describe("vi.importActual and vi.importMock are edges, with or without a type argument", () => {
	test.each([
		[
			"vi.importActual with a type argument",
			'vi.importActual<typeof import("./leaf")>("./leaf");',
		],
		[
			"vi.importMock with a type argument",
			'vi.importMock<typeof import("./leaf")>("./leaf");',
		],
		["vi.importActual without vi.mock", 'vi.importActual("./leaf");'],
	])("%s selects the test that calls it", (_label, call) => {
		const root = createFixtureRepository({
			...baseFixture(),
			"apps/web/src/loads.test.ts": `${call}\nexport const ok = true;\n`,
		});
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["apps/web/src/leaf.ts"],
			deletedFiles: [],
		});
		const web = plan.packages.find((item) => item.pkgDir === "apps/web");
		expect(web?.files).toContain("src/loads.test.ts");
	});
});

describe("git listings are read with -z: a non-ASCII path is its own name", () => {
	test("a new file with a non-ASCII letter in its name is listed under that name", () => {
		const root = createFixtureRepository({
			"apps/web/src/base.ts": "export const b = 1;\n",
		});
		function git(args: string[]) {
			return spawnSync(
				Bun.which("git") ?? "/usr/bin/git",
				[
					"-C",
					root,
					"-c",
					"user.name=test",
					"-c",
					"user.email=test@example.com",
					"-c",
					"commit.gpgsign=false",
					...args,
				],
				{ encoding: "utf8" }
			);
		}
		expect(git(["init", "-q"]).status).toBe(0);
		expect(git(["add", "-A"]).status).toBe(0);
		expect(git(["commit", "-q", "-m", "base"]).status).toBe(0);
		writeFileSync(
			path.join(root, "apps/web/src/café.ts"),
			"export const c = 1;\n"
		);
		expect(collectGitChanges(root, "HEAD")).toEqual({
			ok: true,
			changedFiles: ["apps/web/src/café.ts"],
			deletedFiles: [],
		});
	});
});

describe("style files: every form that loads another file is an edge", () => {
	const STYLE_FIXTURE: Record<string, string> = {
		...baseFixture(),
		"packages/ui/src/_typography.scss": "$font: 1px;\n",
		"packages/ui/src/bare.scss":
			'@use "typography";\n.a { font: typography.$font; }\n',
		"packages/ui/src/bare.test.tsx":
			'import "./bare.scss";\nexport const ok = 1;\n',
		"packages/ui/src/multi.scss": '@import "./tokens", "./second";\n',
		"packages/ui/src/second.scss": "$s: 1;\n",
		"packages/ui/src/multi.test.tsx":
			'import "./multi.scss";\nexport const ok = 1;\n',
		"packages/ui/src/url.scss": '@import url("plain.css");\n',
		"packages/ui/src/plain.css": "a { color: red; }\n",
		"packages/ui/src/url.test.tsx":
			'import "./url.scss";\nexport const ok = 1;\n',
		"packages/ui/src/comp.module.scss":
			'.a { composes: b from "./other.module.scss"; }\n',
		"packages/ui/src/other.module.scss": ".b { color: red; }\n",
		"packages/ui/src/comp.test.tsx":
			'import "./comp.module.scss";\nexport const ok = 1;\n',
		"packages/ui/src/loader.scss":
			'@use "sass:meta";\n@include meta.load-css("./theme");\n',
		"packages/ui/src/theme.scss": "$t: 1;\n",
		"packages/ui/src/loader.test.tsx":
			'import "./loader.scss";\nexport const ok = 1;\n',
		"packages/ui/src/hero.scss": '.h { background: url("./hero.png"); }\n',
		"packages/ui/src/hero.png": "png\n",
		"packages/ui/src/hero.test.tsx":
			'import "./hero.scss";\nexport const ok = 1;\n',
	};

	test.each([
		[
			"a partial named by a bare @use",
			"packages/ui/src/_typography.scss",
			"src/bare.test.tsx",
		],
		[
			"the second name of an @import list",
			"packages/ui/src/second.scss",
			"src/multi.test.tsx",
		],
		[
			"a stylesheet imported with @import url()",
			"packages/ui/src/plain.css",
			"src/url.test.tsx",
		],
		[
			"a file named by composes ... from",
			"packages/ui/src/other.module.scss",
			"src/comp.test.tsx",
		],
		[
			"a file loaded by meta.load-css",
			"packages/ui/src/theme.scss",
			"src/loader.test.tsx",
		],
		[
			"an asset named by url()",
			"packages/ui/src/hero.png",
			"src/hero.test.tsx",
		],
	])("%s selects the test that reaches it", (_label, changed, expected) => {
		const root = createFixtureRepository(STYLE_FIXTURE);
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: [changed],
			deletedFiles: [],
		});
		const ui = plan.packages.find((item) => item.pkgDir === "packages/ui");
		expect(ui?.files).toEqual([expected]);
	});
});

describe("the files a package's test config reaches are triggers of the whole package", () => {
	test("a file that the setup file of the web config imports selects every web test", () => {
		const root = createFixtureRepository({
			...baseFixture(),
			"apps/web/vitest.config.ts":
				'export default { test: { setupFiles: ["./test-stubs/loader.ts"] } };\n',
			"apps/web/test-stubs/loader.ts":
				'import { guard } from "../src/guard.ts";\nexport { guard };\n',
			"apps/web/src/guard.ts": "export const guard = 1;\n",
		});
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["apps/web/src/guard.ts"],
			deletedFiles: [],
		});
		const web = plan.packages.find((item) => item.pkgDir === "apps/web");
		expect(web?.reason).toContain("test config or setup changed");
	});

	test("a vitest.setup.ts named by the design system config selects its whole suite", () => {
		const root = createFixtureRepository({
			...baseFixture(),
			"packages/ui/vitest.config.ts":
				'export default { test: { setupFiles: ["./vitest.setup.ts"] } };\n',
			"packages/ui/vitest.setup.ts": "export const setup = 1;\n",
		});
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["packages/ui/vitest.setup.ts"],
			deletedFiles: [],
		});
		const ui = plan.packages.find((item) => item.pkgDir === "packages/ui");
		expect(ui?.reason).toContain("test config or setup changed");
		expect(ui?.files).toEqual([
			"src/Button.test.tsx",
			"src/Other.test.tsx",
		]);
	});
});
