import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { buildTestJobs } from "./jobs.ts";
import { planAffectedTests } from "./plan.ts";
import type { SelectedJob, TestJob } from "./run.ts";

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

/** Two scored packages: web depends on ui. */
const CHAIN_FIXTURE = {
	"packages/ui/package.json": JSON.stringify({
		name: "@test/ui",
		exports: { ".": "./src/index.ts" },
		scripts: { test: "vitest run" },
		jos: { tests: { coverage: true } },
	}),
	"packages/ui/src/index.ts": "export const ui = 1;\n",
	"packages/ui/src/index.test.ts":
		'import { ui } from "./index";\nexport { ui };\n',
	"apps/web/package.json": JSON.stringify({
		name: "@test/web",
		dependencies: { "@test/ui": "workspace:*" },
		scripts: { test: "vitest run" },
		jos: { tests: { coverage: true } },
	}),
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
		const prepared = job.prepare(["apps/web/src/page.test.ts"], false);
		expect(prepared.spec.args).toEqual([
			"run",
			"--silent",
			"test",
			"src/page.test.ts",
		]);
	});
});

function webRun(hasRunList: boolean) {
	const root = fixture(CHAIN_FIXTURE);
	const plan = planAffectedTests({
		repoRoot: root,
		changedFiles: ["apps/web/src/page.ts"],
		deletedFiles: [],
	});
	const job = selectedJobFor(buildTestJobs(root, plan), "@test/web");
	return job.prepare(["apps/web/src/page.test.ts"], hasRunList);
}

describe("a package run", () => {
	test("without the list, a clean exit is a pass of every file, with unknown files", () => {
		const run = webRun(false);
		expect(run.spec.env?.TURBO_JOS_RUN).toBeUndefined();
		const outcome = {
			signal: null,
			error: undefined,
			output: "",
			milliseconds: 1,
		};
		expect(run.passesOf({ ...outcome, status: 0 })).toEqual([
			{ testFile: "apps/web/src/page.test.ts", ranFiles: undefined },
		]);
		expect(run.passesOf({ ...outcome, status: 1 })).toEqual([]);
		run.cleanup();
	});

	test("with the list, the runner writes what it loaded", () => {
		const run = webRun(true);
		expect(run.spec.env?.TURBO_JOS_RUN).toBeDefined();
		run.cleanup();
	});
});
