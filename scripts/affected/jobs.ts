/**
 * The commands that `check:affected` runs: the read-only steps and the test
 * jobs for the plan. Each test job says which files it may skip and how to read
 * what its run left behind. Nothing here spawns a process.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import type { PassRun } from "./passed.ts";
import type { AffectedTestPlan, PackageTestPlan } from "./plan.ts";
import { commandEnvironment } from "./process.ts";
import {
	type CommandOutcome,
	type CommandSpec,
	type PlainJob,
	type PreparedRun,
	type SelectedJob,
	type TestJob,
	isFailure,
} from "./run.ts";
import {
	passesOfBunReport,
	passedFilesOfFailedRun,
	passesOfUsedFiles,
	ranFileCountOf,
	type ReadFile,
} from "./runUnit.ts";
import { parseJsonOrUndefined, readTextOrUndefined } from "./shared.ts";

/** The runner's exit status when tests failed. Any other one is a fault of the run itself. */
const FAILED_TESTS_EXIT = 1;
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

type Manifest = { scripts?: { test?: unknown } };

function readManifest(
	repositoryRoot: string,
	packageDirectory: string
): Manifest | undefined {
	const text = readTextOrUndefined(
		path.join(repositoryRoot, packageDirectory, "package.json")
	);
	if (text === undefined) return undefined;
	return parseJsonOrUndefined(text) as Manifest | undefined;
}

/** The config file whose text names the plugin that lists the files each test used. */
const VITE_CONFIG_FILES = [
	"vite.config.ts",
	"vite.config.js",
	"vite.config.mts",
];
const USED_FILES_PLUGIN = "usedFilesPlugin(";

/** True when the package's Vite config uses the used-files plugin, so its runs list the files each test used. */
function listsUsedFiles(
	repositoryRoot: string,
	packageDirectory: string
): boolean {
	return VITE_CONFIG_FILES.some(
		(name) =>
			readTextOrUndefined(
				path.join(repositoryRoot, packageDirectory, name)
			)?.includes(USED_FILES_PLUGIN) === true
	);
}

/** The config-vite runner's wrapper, as the package's test script names it. */
const CONFIG_VITE_RUNNER = "packages/config-vite/src/cli.ts";

/** The shared suite that writes a fixture into the `src/` of the package that runs it. */
const FIXTURE_WRITING_SUITE = "config-oxlint/chrome76.testing";

/**
 * True when the run writes nothing into the repository, so another run may go beside it: the
 * package uses the config-vite wrapper, and none of the files runs the fixture-writing suite.
 * The other runners (`bun test`) have tests that write into a package's `src/`.
 */
function writesNoSource(
	repositoryRoot: string,
	packageDirectory: string,
	candidates: readonly string[]
): boolean {
	const test = readManifest(repositoryRoot, packageDirectory)?.scripts?.test;
	if (typeof test !== "string" || !test.includes(CONFIG_VITE_RUNNER)) {
		return false;
	}
	return !candidates.some((file) =>
		readTextOrUndefined(path.join(repositoryRoot, file))?.includes(
			FIXTURE_WRITING_SUITE
		)
	);
}

/** A run with no directory of its own has nothing to remove. */
function noCleanup(): void {
	// Nothing was created for this run.
}

function removeDirectory(directory: string): void {
	rmSync(directory, { recursive: true, force: true });
}

/** A pass of every file, for a package whose runs do not list the files that each test used. */
function passesWithoutLists(files: readonly string[]): PassRun[] {
	return files.map((testFile) => ({ testFile, ranFiles: undefined }));
}

/**
 * How many of the started files did not run. A file that ran wrote its list; without lists, the
 * runner's summary has to do. Without a summary, nothing says that any file ran.
 */
function leftOutOf(
	outcome: CommandOutcome,
	files: readonly string[],
	readList: ReadFile | undefined
): number {
	const uncounted = files.length - (ranFileCountOf(outcome.output) ?? 0);
	const unlisted =
		readList === undefined
			? 0
			: files.length - passesOfUsedFiles(readList, files).length;
	return Math.max(0, uncounted, unlisted);
}

/** A run whose test files each write the list of the files that they used, into a directory of the run. */
function listingRun(
	spec: CommandSpec,
	packageDirectory: string,
	files: string[]
): PreparedRun {
	const listDirectory = mkdtempSync(path.join(tmpdir(), "jos-affected-run-"));
	const readList = readUnitFile(listDirectory);
	return {
		spec: {
			...spec,
			env: { ...commandEnvironment(), JOS_USED_FILES_DIR: listDirectory },
		},
		passesOf: (outcome) => {
			if (!isFailure(outcome)) return passesOfUsedFiles(readList, files);
			if (outcome.status !== FAILED_TESTS_EXIT) return [];
			const prefix = `${packageDirectory}/`;
			const passed = passedFilesOfFailedRun(
				outcome.output,
				files.map((file) => file.slice(prefix.length))
			).map((file) => prefix + file);
			// Without trusted lists, a failed run vouches for nothing.
			return passesOfUsedFiles(readList, passed).filter(
				(pass) => pass.ranFiles !== undefined
			);
		},
		leftOut: (outcome) => leftOutOf(outcome, files, readList),
		cleanup: () => {
			removeDirectory(listDirectory);
		},
	};
}

/**
 * A package's own test script over the given files. A package whose Vite config
 * uses the used-files plugin writes a list of the files each test used into a
 * run directory; its passes are what the record keeps.
 */
function packageRunner(
	repositoryRoot: string,
	packageDirectory: string,
	packageName: string,
	candidates: string[]
): SelectedJob {
	const isListing = listsUsedFiles(repositoryRoot, packageDirectory);
	return {
		kind: "selected",
		name: `tests (${packageName})`,
		candidates,
		trusted: true,
		canRunBeside: writesNoSource(
			repositoryRoot,
			packageDirectory,
			candidates
		),
		prepare(files: string[]): PreparedRun {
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
			return isListing
				? listingRun(spec, packageDirectory, files)
				: {
						spec,
						// The summary must count exactly these files: a name can match a second file.
						passesOf: (outcome) =>
							!isFailure(outcome) &&
							ranFileCountOf(outcome.output) === files.length
								? passesWithoutLists(files)
								: [],
						leftOut: (outcome) =>
							leftOutOf(outcome, files, undefined),
						cleanup: noCleanup,
					};
		},
	};
}

/** The scripts' tests run alone, so they may use most of a 4-core machine. */
const SCRIPT_TEST_WORKERS = 3;

/** The scripts' own tests under `bun test`, with a JUnit report: one suite per file, so each file can be recorded. */
function scriptTestJob(repositoryRoot: string, files: string[]): SelectedJob {
	return {
		kind: "selected",
		name: "tests (scripts)",
		candidates: files,
		trusted: true,
		canRunBeside: false,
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
						`--parallel=${SCRIPT_TEST_WORKERS}`,
						"--reporter=junit",
						`--reporter-outfile=${path.join(directory, "junit.xml")}`,
						...chunk,
					],
					cwd: repositoryRoot,
					capture: false,
				},
				passesOf: (outcome) =>
					isFailure(outcome)
						? []
						: passesOfBunReport(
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

/**
 * Lint, typecheck, fallow and jos-quality: read-only, so they run at the same time.
 * `typedLintFiles` is the typed lint's narrowed list (scripts/affected/typeReach.ts):
 * `undefined` lints every file through turbo's `lint:typed` task, as before.
 */
export function readOnlySteps(
	repositoryRoot: string,
	options: {
		hasScriptsChanged: boolean;
		typedLintFiles: string[] | undefined;
	}
): CommandSpec[] {
	function step(name: string, command: string, args: string[]): CommandSpec {
		return {
			name,
			command,
			args,
			cwd: repositoryRoot,
			capture: true,
			isBackground: true,
		};
	}
	const turboLintTasks =
		options.typedLintFiles === undefined ? ["lint:typed"] : [];
	// The lint passes run as their own turbo tasks, so an edit of one SCSS file
	// does not run the typed lint. The `lint` task would run all of them.
	const steps: CommandSpec[] = [
		step("lint + typecheck (affected)", "bunx", [
			"--bun",
			"turbo",
			"run",
			"lint:oxlint",
			...turboLintTasks,
			"lint:style",
			"lint:bundles",
			"typecheck",
			"--affected",
			"--continue",
		]),
	];
	if (
		options.typedLintFiles !== undefined &&
		options.typedLintFiles.length > 0
	) {
		steps.push(
			step(`typed lint (${options.typedLintFiles.length} files)`, "bun", [
				"packages/lint-typed/src/cli.ts",
				...options.typedLintFiles,
			])
		);
	}
	if (options.hasScriptsChanged) {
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
