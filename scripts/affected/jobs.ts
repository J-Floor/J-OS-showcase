/**
 * The commands that `check:affected` runs: the read-only steps and the test
 * jobs for the plan. Each test job says which files it may skip and how to read
 * what its run left behind. Nothing here spawns a process.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import type { AffectedTestPlan, PackageTestPlan } from "./plan.ts";
import { commandEnvironment } from "./process.ts";
import {
	type CommandSpec,
	type PlainJob,
	type PreparedRun,
	type SelectedJob,
	type TestJob,
	isFailure,
} from "./run.ts";
import {
	passesOfBunReport,
	passesOfUnit,
	readRunUnit,
	type ReadFile,
} from "./runUnit.ts";
import { parseJsonOrUndefined, readTextOrUndefined } from "./shared.ts";

const SAFE_UNIT_NAME = /^[\w./-]+$/;

/** A reader of the files in one run directory. Names that leave it read nothing. */
function readUnitFile(directory: string): ReadFile {
	return (name) => {
		if (
			!SAFE_UNIT_NAME.test(name) ||
			name.includes("..") ||
			name.startsWith("/")
		) {
			return;
		}
		return readTextOrUndefined(path.join(directory, name));
	};
}

function isCoverageScored(
	repositoryRoot: string,
	packageDirectory: string
): boolean {
	const text = readTextOrUndefined(
		path.join(repositoryRoot, packageDirectory, "package.json")
	);
	if (text === undefined) return false;
	const manifest = parseJsonOrUndefined(text) as
		| { jos?: { tests?: { coverage?: unknown } } }
		| undefined;
	if (manifest === undefined) return false;
	return manifest.jos?.tests?.coverage === true;
}

/** A run with no directory of its own has nothing to remove. */
function noCleanup(): void {
	// Nothing was created for this run.
}

function removeDirectory(directory: string): void {
	rmSync(directory, { recursive: true, force: true });
}

/**
 * A package's own test script over the given files. A coverage-scored package
 * writes a run unit (TURBO_JOS_RUN); its passes are what the record keeps.
 */
function packageRunner(
	repositoryRoot: string,
	packageDirectory: string,
	packageName: string,
	candidates: string[]
): SelectedJob {
	const isScored = isCoverageScored(repositoryRoot, packageDirectory);
	return {
		kind: "selected",
		name: `tests (${packageName})`,
		candidates,
		trusted: true,
		canListFiles: isScored,
		prepare(files: string[], hasRunList: boolean): PreparedRun {
			const spec: CommandSpec = {
				name: `tests (${packageName})`,
				command: "bun",
				args: [
					"run",
					// The script's own echo would print every file name of the run once more.
					"--silent",
					"test",
					...files.map((file) =>
						file.slice(packageDirectory.length + 1)
					),
				],
				cwd: path.join(repositoryRoot, packageDirectory),
				capture: false,
			};
			if (!hasRunList) {
				// A clean exit says that every file passed.
				return {
					spec,
					passesOf: (outcome) =>
						isFailure(outcome)
							? []
							: files.map((testFile) => ({
									testFile,
									ranFiles: undefined,
								})),
					cleanup: noCleanup,
				};
			}
			const unitDirectory = mkdtempSync(
				path.join(tmpdir(), "jos-affected-run-")
			);
			const environment = commandEnvironment();
			spec.env = {
				...environment,
				CODE_HEALTH: "1",
				TURBO_JOS_RUN: unitDirectory,
				TURBO_JOS_REPO_ROOT: repositoryRoot,
				TURBO_JOS_PACKAGE: packageName,
				TURBO_JOS_ATTEMPT: environment.TURBO_JOS_ATTEMPT ?? "1",
			};
			return {
				spec,
				passesOf: (outcome) => {
					const unit = readRunUnit(
						readUnitFile(unitDirectory),
						outcome.status
					);
					return unit.isOk()
						? passesOfUnit(unit.value, new Set(files))
						: [];
				},
				cleanup: () => {
					removeDirectory(unitDirectory);
				},
			};
		},
	};
}

/** The scripts' own tests under `bun test`, with a JUnit report: one suite per file, so each file can be recorded. */
function scriptTestJob(repositoryRoot: string, files: string[]): SelectedJob {
	return {
		kind: "selected",
		name: "tests (scripts)",
		candidates: files,
		trusted: true,
		canListFiles: false,
		prepare(chunk: string[]): PreparedRun {
			const directory = mkdtempSync(
				path.join(tmpdir(), "jos-affected-bun-")
			);
			return {
				spec: {
					name: "tests (scripts)",
					command: "bun",
					args: [
						"test",
						"--reporter=junit",
						`--reporter-outfile=${path.join(directory, "junit.xml")}`,
						...chunk,
					],
					cwd: repositoryRoot,
					capture: false,
				},
				passesOf: (outcome) =>
					passesOfBunReport(
						readUnitFile(directory)("junit.xml"),
						outcome.status,
						chunk
					),
				cleanup: () => {
					removeDirectory(directory);
				},
			};
		},
	};
}

function plainStep(
	repositoryRoot: string,
	name: string,
	command: string,
	args: string[]
): PlainJob {
	return {
		kind: "plain",
		name,
		spec: { name, command, args, cwd: repositoryRoot, capture: false },
	};
}

/** Used when git cannot list the changes: turbo's own affected selection. */
function turboAffectedTestJobs(
	repositoryRoot: string,
	label: string
): PlainJob[] {
	return [
		plainStep(repositoryRoot, label, "bunx", [
			"--bun",
			"turbo",
			"run",
			"test",
			"--concurrency=1",
			"--affected",
			"--filter=!@j-os/lint-typed",
			"--continue",
		]),
		plainStep(repositoryRoot, `${label} (@j-os/lint-typed)`, "bunx", [
			"--bun",
			"turbo",
			"run",
			"test",
			"--affected",
			"--filter=@j-os/lint-typed",
			"--continue",
		]),
	];
}

function packageJobs(
	repositoryRoot: string,
	packagePlan: PackageTestPlan,
	untrustedDirectories: ReadonlySet<string>
): TestJob[] {
	if (packagePlan.mode === "full") {
		console.log(
			`check:affected: ${packagePlan.pkgName} -> full suite (${packagePlan.reason})`
		);
		return [
			plainStep(
				repositoryRoot,
				`tests (${packagePlan.pkgName} full)`,
				"bunx",
				[
					"--bun",
					"turbo",
					"run",
					"test",
					`--filter=${packagePlan.pkgName}`,
					"--continue",
				]
			),
		];
	}
	if (packagePlan.files.length === 0) return [];
	console.log(
		`check:affected: ${packagePlan.pkgName} -> ${packagePlan.files.length} candidate test file(s) (${packagePlan.reason})`
	);
	const runner = packageRunner(
		repositoryRoot,
		packagePlan.pkgDir,
		packagePlan.pkgName,
		packagePlan.files.map((file) => `${packagePlan.pkgDir}/${file}`)
	);
	// A package whose inputs the record cannot vouch for runs every candidate and records nothing.
	const isTrusted =
		runner.trusted && !untrustedDirectories.has(packagePlan.pkgDir);
	return [{ ...runner, trusted: isTrusted }];
}

/** The test jobs for a plan, in order: the scripts' tests, then each package. */
export function buildTestJobs(
	repositoryRoot: string,
	plan: AffectedTestPlan | undefined
): TestJob[] {
	if (plan === undefined) {
		return turboAffectedTestJobs(
			repositoryRoot,
			"affected tests (turbo fallback)"
		);
	}
	const jobs: TestJob[] = [];
	if (plan.mode === "fallback-all") {
		console.log(
			`check:affected: ${plan.reason}; every package's tests are candidates`
		);
	}
	if (plan.scriptTests.length > 0) {
		jobs.push(scriptTestJob(repositoryRoot, plan.scriptTests));
	}
	const untrustedDirectories = new Set(plan.untrustedPackageDirs);
	for (const packagePlan of plan.packages) {
		jobs.push(
			...packageJobs(repositoryRoot, packagePlan, untrustedDirectories)
		);
	}
	return jobs;
}

/** Lint, typecheck, fallow and jos-quality: read-only, so they run at the same time. */
export function readOnlySteps(
	repositoryRoot: string,
	plan: AffectedTestPlan | undefined
): CommandSpec[] {
	function step(name: string, command: string, args: string[]): CommandSpec {
		return { name, command, args, cwd: repositoryRoot, capture: true };
	}
	// The lint passes run as their own turbo tasks, so an edit of one SCSS file
	// does not run the typed lint. The `lint` task would run all of them.
	const steps: CommandSpec[] = [
		step("lint + typecheck (affected)", "bunx", [
			"--bun",
			"turbo",
			"run",
			"lint:oxlint",
			"lint:typed",
			"lint:style",
			"lint:bundles",
			"typecheck",
			"--affected",
			"--continue",
		]),
	];
	if (plan === undefined || plan.scriptsChanged) {
		steps.push(
			step("lint scripts", "bun", ["run", "lint:scripts"]),
			step("typecheck scripts", "bun", ["run", "typecheck:scripts"])
		);
	}
	steps.push(
		step("dead code (fallow dead-code)", "bunx", ["fallow", "dead-code"]),
		step("duplication (fallow dupes)", "bunx", [
			"fallow",
			"dupes",
			"--fail-on-issues",
		]),
		step("duplication (jos-quality dry)", "bun", [
			"packages/native/src/run.ts",
			"jos-quality",
			"dry",
		])
	);
	return steps;
}
