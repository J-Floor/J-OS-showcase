import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { createPassRecord } from "./passed.ts";
import {
	isDocOnlyFile,
	isPackageTrigger,
	isRootTrigger,
	turboGlobalDependencies,
} from "./shapingInputs.ts";
import { writeRepository } from "./testRepository.ts";
import type { WorkspacePackage } from "./workspaces.ts";

const NOON = Date.parse("2026-12-20T12:00:00Z");
const TEST_FILE = "pkg/src/a.test.ts";
const PACKAGE: WorkspacePackage = {
	dir: "pkg",
	name: "@t/pkg",
	testScript: "vitest run",
	supportsFileArgs: true,
	exportsMap: new Map(),
	wildcardExports: [],
	workspaceDeps: new Set(),
};
/** The global dependencies of this repository's turbo.json. */
const TURBO = {
	globalDependencies: [
		"bunfig.toml",
		"apps/*/bunfig.toml",
		"packages/*/bunfig.toml",
		"patches/**",
		"packages/native/pin.json",
		"crates/jos-vite-hooks/**",
		"Cargo.toml",
		"Cargo.lock",
		"rust-toolchain.toml",
	],
};
const BASE: Record<string, string> = {
	"package.json": '{"name":"root"}\n',
	"bun.lock": "lock v1\n",
	"turbo.json": `${JSON.stringify(TURBO)}\n`,
	"node_modules/.bun/pkg@1.0.0/package.json": "{}\n",
	"pkg/package.json": '{"name":"@t/pkg"}\n',
	"pkg/src/a.ts": "export const a = 1;\n",
	[TEST_FILE]: 'import { a } from "./a.ts";\nexport const t = a;\n',
};
/** Root files and trees the planner runs the whole suite for. */
const ROOT_TRIGGERS = [
	"tsconfig.json",
	"patches/a.patch",
	"packages/native/pin.json",
	"packages/config-vite/x.ts",
	"packages/sass-native/x.ts",
	"Cargo.toml",
	"Cargo.lock",
	"rust-toolchain.toml",
	"bunfig.toml",
	"apps/chat/bunfig.toml",
	"crates/jos-vite-hooks/index.ts",
];
/** Files inside pkg the planner runs the whole package for. */
const PACKAGE_TRIGGERS = [
	"pkg/tsconfig.json",
	"pkg/tsconfig.app.json",
	"pkg/vite.config.ts",
	"pkg/vite.config.dev.ts",
	"pkg/vitest.config.ts",
	"pkg/setup.ts",
	"pkg/test-stubs/setup.ts",
	"pkg/src/test/helper.ts",
	"pkg/convex/schema.ts",
	"pkg/convex/_generated/api.ts",
];
/** Files the record hashes without the planner running anything for them. */
const RECORD_ONLY = [".npmrc", "pkg/bunfig.toml", "pkg/.env.test"];

function recordFor(root: string) {
	return createPassRecord({
		repositoryRoot: root,
		dependencies: new Map([[TEST_FILE, new Set(["pkg/src/a.ts"])]]),
		globDependencies: new Map(),
		workspaces: [PACKAGE],
		barrels: new Set(),
		broadDependencies: new Map(),
		mockCandidates: new Map(),
		directory: path.join(root, ".store"),
		environment: {},
		runtime: { bun: "1", node: "1", platform: "linux", arch: "x64" },
		now: () => NOON,
	});
}

function setFile(root: string, file: string, content: string): void {
	mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
	writeFileSync(path.join(root, file), content, "utf8");
}

describe("the planner's triggers are declared once and every one shapes the record", () => {
	test("each root trigger is a trigger of the planner", () => {
		const globs = turboGlobalDependencies(
			writeRepository(BASE, "jos-shaping-inputs-")
		);
		for (const file of ROOT_TRIGGERS) {
			expect(isRootTrigger(file, globs)).toBe(true);
		}
	});

	test("each package trigger is a trigger of the planner", () => {
		for (const file of PACKAGE_TRIGGERS) {
			expect(isPackageTrigger(file.slice("pkg/".length))).toBe(true);
		}
	});

	for (const file of [
		...ROOT_TRIGGERS,
		...PACKAGE_TRIGGERS,
		...RECORD_ONLY,
	]) {
		test(`an edit of ${file} ends a pass of a test in pkg`, () => {
			const before = BASE[file] ?? "v1\n";
			const root = writeRepository(
				{ ...BASE, [file]: before },
				"jos-shaping-inputs-"
			);
			const recorder = recordFor(root);
			recorder.snapshot([TEST_FILE]);
			recorder.record([{ testFile: TEST_FILE, ranFiles: [] }]);
			expect(recordFor(root).hasPassed(TEST_FILE)).toBe(true);
			setFile(root, file, `${before}v2\n`);
			expect(recordFor(root).hasPassed(TEST_FILE)).toBe(false);
		});
	}
});

describe("docs shape no run", () => {
	test.each([
		"pkg/README.md",
		"pkg/AGENTS.md",
		"pkg/.agents/skills/a/SKILL.md",
		"pkg/.agents/skills/a/icon.svg",
		".spindle.toml",
		"docs/spindle/tasks/001.md",
	])("an edit of %s keeps a pass of a test in pkg", (file) => {
		expect(isDocOnlyFile(file)).toBe(true);
		const root = writeRepository(
			{ ...BASE, [file]: "v1\n" },
			"jos-shaping-inputs-"
		);
		const recorder = recordFor(root);
		recorder.snapshot([TEST_FILE]);
		recorder.record([{ testFile: TEST_FILE, ranFiles: [] }]);
		setFile(root, file, "v2\n");
		expect(recordFor(root).hasPassed(TEST_FILE)).toBe(true);
	});

	test("another asset of the package is no doc", () => {
		expect(isDocOnlyFile("pkg/public/data.txt")).toBe(false);
		expect(isDocOnlyFile("docs/spindle-other/a.ts")).toBe(false);
	});
});

describe("the test runner does not load .env files", () => {
	test("the check starts without them, so it hands none to its tests", () => {
		const root = path.resolve(import.meta.dir, "../..");
		const manifest = JSON.parse(
			readFileSync(path.join(root, "package.json"), "utf8")
		) as { scripts: Record<string, string> };
		expect(manifest.scripts["check:affected"]).toBe(
			"bun --no-env-file scripts/check-affected.ts"
		);
	});

	test("a workspace test script that runs the config-vite runner passes --no-env-file to bun", () => {
		const root = path.resolve(import.meta.dir, "../..");
		const runners = [
			...new Bun.Glob("{apps,packages}/*/package.json").scanSync({
				cwd: root,
			}),
		]
			.map((manifest) => {
				const parsed = JSON.parse(
					readFileSync(path.join(root, manifest), "utf8")
				) as { scripts?: { test?: unknown } };
				return { manifest, script: parsed.scripts?.test };
			})
			.filter(
				(entry) =>
					typeof entry.script === "string" &&
					entry.script.includes("packages/config-vite/src/cli.ts")
			);
		expect(runners.length).toBeGreaterThan(0);
		const unflagged = runners
			.filter(
				({ script }) =>
					!/^bun --no-env-file \.\.\/\.\.\/packages\/config-vite\/src\/cli\.ts$/.test(
						String(script)
					)
			)
			.map(({ manifest }) => manifest);
		expect(unflagged).toEqual([]);
		expect(
			existsSync(path.join(root, "packages/config-vite/src/cli.ts"))
		).toBe(true);
	});
});
