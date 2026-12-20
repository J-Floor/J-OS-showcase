import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { buildTestJobs, readOnlySteps } from "./jobs.ts";
import { planAffectedTests } from "./plan.ts";
import type { SelectedJob, TestJob } from "./run.ts";
import { PARSE_FAILURE_FILE, usedFileName } from "./runUnit.ts";

const ROOT = "/repo";
const temporaryDirectories: string[] = [];

afterEach(() => {
	while (temporaryDirectories.length > 0) {
		const directory = temporaryDirectories.pop();
		if (directory !== undefined) {
			rmSync(directory, { recursive: true, force: true });
		}
	}
});

function fixture(files: Record<string, string>): string {
	const root = mkdtempSync(path.join(tmpdir(), "jos-affected-jobs-"));
	temporaryDirectories.push(root);
	for (const [relativePath, content] of Object.entries(files)) {
		const full = path.join(root, relativePath);
		mkdirSync(path.dirname(full), { recursive: true });
		writeFileSync(full, content, "utf8");
	}
	return root;
}

/** Two packages: web depends on ui. Only web's Vite config uses the used-files plugin. */
const CHAIN_FIXTURE = {
	"packages/ui/package.json": JSON.stringify({
		name: "@test/ui",
		exports: { ".": "./src/index.ts" },
		scripts: { test: "vitest run" },
	}),
	"packages/ui/src/index.ts": "export const ui = 1;\n",
	"packages/ui/src/index.test.ts":
		'import { ui } from "./index";\nexport { ui };\n',
	"apps/web/package.json": JSON.stringify({
		name: "@test/web",
		dependencies: { "@test/ui": "workspace:*" },
		scripts: { test: "vitest run" },
	}),
	"apps/web/vite.config.ts":
		'import { usedFilesPlugin } from "@j-os/config-vite";\nexport default { plugins: [usedFilesPlugin({ repositoryRoot: "" })] };\n',
	"apps/web/src/page.ts": 'import { ui } from "@test/ui";\nexport { ui };\n',
	"apps/web/src/page.test.ts": 'import "./page";\n',
};

function selectedJobFor(jobs: TestJob[], name: string): SelectedJob {
	const found = jobs.find(
		(job): job is SelectedJob =>
			job.kind === "selected" && job.name === `tests (${name})`
	);
	if (found === undefined) throw new Error(`no selected job for ${name}`);
	return found;
}

describe("buildTestJobs: an untracked asset makes its package and its downstream untrusted", () => {
	test("the owner's job is untrusted when a non-code asset that no code imports changed", () => {
		const root = fixture(CHAIN_FIXTURE);
		mkdirSync(path.join(root, "apps/web/public"), { recursive: true });
		writeFileSync(path.join(root, "apps/web/public/data.txt"), "a\n");
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["apps/web/public/data.txt"],
			deletedFiles: [],
		});
		expect(plan.untrustedPackageDirs).toEqual(["apps/web"]);
		const jobs = buildTestJobs(root, plan);
		expect(selectedJobFor(jobs, "@test/web").trusted).toBe(false);
	});

	test("a package downstream of the untracked asset's package is untrusted too", () => {
		const root = fixture(CHAIN_FIXTURE);
		mkdirSync(path.join(root, "packages/ui/public"), { recursive: true });
		writeFileSync(path.join(root, "packages/ui/public/data.txt"), "a\n");
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["packages/ui/public/data.txt"],
			deletedFiles: [],
		});
		expect(plan.untrustedPackageDirs).toEqual(["apps/web", "packages/ui"]);
		const jobs = buildTestJobs(root, plan);
		expect(selectedJobFor(jobs, "@test/ui").trusted).toBe(false);
		expect(selectedJobFor(jobs, "@test/web").trusted).toBe(false);
	});

	test("a scored package with a code change stays trusted", () => {
		const root = fixture(CHAIN_FIXTURE);
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["apps/web/src/page.ts"],
			deletedFiles: [],
		});
		expect(plan.untrustedPackageDirs).toEqual([]);
		const jobs = buildTestJobs(root, plan);
		expect(selectedJobFor(jobs, "@test/web").trusted).toBe(true);
	});
});

describe("buildTestJobs: a package's test script starts silently", () => {
	test("bun prints no echo of the script, so the file names are not printed once more", () => {
		const root = fixture(CHAIN_FIXTURE);
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["apps/web/src/page.ts"],
			deletedFiles: [],
		});
		const job = selectedJobFor(buildTestJobs(root, plan), "@test/web");
		const prepared = job.prepare(["apps/web/src/page.test.ts"]);
		expect(prepared.spec.args).toEqual([
			"run",
			"--silent",
			"test",
			"src/page.test.ts",
		]);
	});
});

function webRun(hasPlugin: boolean, names = ["src/page.test.ts"]) {
	const root = fixture(
		hasPlugin
			? CHAIN_FIXTURE
			: {
					...CHAIN_FIXTURE,
					"apps/web/vite.config.ts": "export default {};\n",
				}
	);
	const plan = planAffectedTests({
		repoRoot: root,
		changedFiles: ["apps/web/src/page.ts"],
		deletedFiles: [],
	});
	const job = selectedJobFor(buildTestJobs(root, plan), "@test/web");
	return job.prepare(names.map((name) => `apps/web/${name}`));
}

const OUTCOME = {
	signal: null,
	error: undefined,
	output: "",
	milliseconds: 1,
};

describe("a package run", () => {
	test("without the plugin, a clean exit is a pass of every file, with unknown files", () => {
		const run = webRun(false);
		expect(run.spec.env?.JOS_USED_FILES_DIR).toBeUndefined();
		const output = " Test Files  1 passed (1)\n";
		expect(run.passesOf({ ...OUTCOME, status: 0, output })).toEqual([
			{ testFile: "apps/web/src/page.test.ts", ranFiles: undefined },
		]);
		expect(run.passesOf({ ...OUTCOME, status: 1, output })).toEqual([]);
		run.cleanup();
	});

	test("with the plugin, every run gets a list directory, and the passes read the lists", () => {
		const run = webRun(true);
		const directory = run.spec.env?.JOS_USED_FILES_DIR;
		expect(directory).toBeDefined();
		if (directory === undefined) return;
		writeFileSync(
			path.join(directory, usedFileName("apps/web/src/page.test.ts")),
			JSON.stringify({
				file: "apps/web/src/page.test.ts",
				used: ["apps/web/src/page.ts", "apps/web/src/page.ts"],
				asked: [],
			})
		);
		expect(run.passesOf({ ...OUTCOME, status: 0 })).toMatchObject([
			{
				testFile: "apps/web/src/page.test.ts",
				ranFiles: ["apps/web/src/page.ts"],
			},
		]);
		run.cleanup();
	});

	test("a failed run keeps the files that passed and wrote a list, by their repository paths", () => {
		const names = [
			"src/page.test.ts",
			"src/bad.test.ts",
			"src/mute.test.ts",
		];
		const run = webRun(true, names);
		const directory = run.spec.env?.JOS_USED_FILES_DIR ?? "";
		for (const name of names.slice(0, 2)) {
			const file = `apps/web/${name}`;
			writeFileSync(
				path.join(directory, usedFileName(file)),
				JSON.stringify({ file, used: [], ran: [], asked: [] })
			);
		}
		const output =
			" Test Files  1 failed | 2 passed (3)\n FAIL  src/bad.test.ts > one\n";
		expect(
			run
				.passesOf({ ...OUTCOME, status: 1, output })
				.map((pass) => pass.testFile)
		).toEqual(["apps/web/src/page.test.ts"]);
		expect(run.passesOf({ ...OUTCOME, status: 2, output })).toEqual([]);
		run.cleanup();
	});

	test("a clean run that counts fewer files than it was given left one out", () => {
		const run = webRun(false, ["src/page.test.ts", "src/gone.test.ts"]);
		function ended(output: string): [number | undefined, number] {
			const outcome = { ...OUTCOME, status: 0, output };
			return [run.leftOut?.(outcome), run.passesOf(outcome).length];
		}
		expect(ended(" Test Files  1 passed (1)\n")).toEqual([1, 0]);
		expect(ended(" Test Files  2 passed (2)\n")).toEqual([0, 2]);
		expect(ended("")).toEqual([2, 0]);
		// One name matched two files: nobody can say which ones ran.
		expect(ended(" Test Files  3 passed (3)\n")).toEqual([0, 0]);
		run.cleanup();
	});

	test("with lists, a file that wrote none was left out, whatever the summary counts", () => {
		const run = webRun(true, ["src/page.test.ts", "src/gone.test.ts"]);
		const file = "apps/web/src/page.test.ts";
		writeFileSync(
			path.join(
				run.spec.env?.JOS_USED_FILES_DIR ?? "",
				usedFileName(file)
			),
			JSON.stringify({ file, used: [], ran: [], asked: [] })
		);
		const output = " Test Files  2 passed (2)\n";
		expect(run.leftOut?.({ ...OUTCOME, status: 0, output })).toBe(1);
		run.cleanup();
	});

	test("a run with a parse failure, or a list that is missing, records no list", () => {
		const run = webRun(true);
		const directory = run.spec.env?.JOS_USED_FILES_DIR ?? "";
		writeFileSync(
			path.join(directory, usedFileName("apps/web/src/page.test.ts")),
			JSON.stringify({
				file: "apps/web/src/page.test.ts",
				used: [],
				asked: [],
			})
		);
		writeFileSync(path.join(directory, PARSE_FAILURE_FILE), "x: y\n");
		expect(run.passesOf({ ...OUTCOME, status: 0 })).toEqual([
			{ testFile: "apps/web/src/page.test.ts", ranFiles: undefined },
		]);
		run.cleanup();
	});
});

describe("buildTestJobs: a job shares a lane only when its runner is the config-vite wrapper", () => {
	test("a package whose test script runs the config-vite wrapper can share a lane; a package on another runner cannot", () => {
		const root = fixture({
			...CHAIN_FIXTURE,
			"apps/web/package.json": JSON.stringify({
				name: "@test/web",
				dependencies: { "@test/ui": "workspace:*" },
				scripts: {
					test: "bun ../../packages/config-vite/src/cli.ts",
				},
			}),
		});
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["packages/ui/src/index.ts"],
			deletedFiles: [],
		});
		const jobs = buildTestJobs(root, plan);
		expect(selectedJobFor(jobs, "@test/web").canRunBeside).toBe(true);
		expect(selectedJobFor(jobs, "@test/ui").canRunBeside).toBe(false);
	});

	test("a package that runs the fixture-writing suite runs alone", () => {
		const root = fixture({
			...CHAIN_FIXTURE,
			"apps/web/package.json": JSON.stringify({
				name: "@test/web",
				dependencies: { "@test/ui": "workspace:*" },
				scripts: {
					test: "bun ../../packages/config-vite/src/cli.ts",
				},
			}),
			"apps/web/src/compat.test.ts":
				'import "@test/ui";\nimport "@j-os/config-oxlint/chrome76.testing.ts";\n',
		});
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["apps/web/src/compat.test.ts"],
			deletedFiles: [],
		});
		const jobs = buildTestJobs(root, plan);
		expect(selectedJobFor(jobs, "@test/web").canRunBeside).toBe(false);
	});
});

describe("readOnlySteps: the typed lint", () => {
	test("undefined lints every file through turbo's lint:typed task", () => {
		const steps = readOnlySteps(ROOT, {
			hasScriptsChanged: false,
			typedLintFiles: undefined,
		});
		expect(steps[0]?.args).toContain("lint:typed");
		expect(steps).toHaveLength(4);
	});

	test("a list leaves lint:typed out of turbo and adds one step for the list", () => {
		const steps = readOnlySteps(ROOT, {
			hasScriptsChanged: false,
			typedLintFiles: ["apps/web/src/a.ts", "apps/web/src/b.tsx"],
		});
		expect(steps[0]?.args).not.toContain("lint:typed");
		expect(steps[1]).toMatchObject({
			name: "typed lint (2 files)",
			command: "bun",
			args: [
				"packages/lint-typed/src/cli.ts",
				"apps/web/src/a.ts",
				"apps/web/src/b.tsx",
			],
			cwd: ROOT,
		});
		expect(steps).toHaveLength(5);
	});

	test("an empty list leaves lint:typed out and adds no step", () => {
		const steps = readOnlySteps(ROOT, {
			hasScriptsChanged: false,
			typedLintFiles: [],
		});
		expect(steps.some((step) => step.args.includes("lint:typed"))).toBe(
			false
		);
		expect(steps).toHaveLength(4);
	});
});
