/**
 * Full coverage + CRAP risk-score sweep using turbo-test run units and
 * jos-coverage: runs every scored package with `CODE_HEALTH=1`, verifies
 * expected run units, merges LCOV + completeness manifests, and runs
 * `jos-quality sweep`.
 *
 * It never builds the Rust tools. `jos-quality` and `jos-coverage` are
 * resolved with `checkedSourceBinary` before any work starts, so a missing or
 * unchecked binary stops the sweep at once with the message that fixes it.
 */
import { spawnSync } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { checkedSourceBinary } from "../../packages/native/src/index.js";

const TOOL_ERROR_EXIT = 2;
const repositoryRoot = process.cwd();

function resolveOrExit(name: string): string {
	const binary = checkedSourceBinary(name);
	if (binary.isErr()) {
		console.error(binary.error);
		process.exit(TOOL_ERROR_EXIT);
	}
	return binary.value;
}

function runChecked(
	command: string,
	args: string[],
	environment: NodeJS.ProcessEnv = process.env
): number {
	const outcome = spawnSync(command, args, {
		cwd: repositoryRoot,
		env: environment,
		stdio: "inherit",
	});
	if (outcome.error !== undefined) {
		console.error(
			`sweep: failed to start ${command}: ${outcome.error.message}`
		);
		return TOOL_ERROR_EXIT;
	}
	return outcome.status ?? TOOL_ERROR_EXIT;
}

function captureOutput(
	command: string,
	args: string[],
	environment: NodeJS.ProcessEnv = process.env
): string | undefined {
	const outcome = spawnSync(command, args, {
		cwd: repositoryRoot,
		env: environment,
		encoding: "utf8",
	});
	if (outcome.status !== 0 || outcome.error !== undefined) return undefined;
	return outcome.stdout;
}

function stageUnits(packagesList: string[], unitsDirectory: string): void {
	mkdirSync(unitsDirectory, { recursive: true });
	for (const packageDirectory of packagesList) {
		const source = path.join(
			repositoryRoot,
			packageDirectory,
			".turbo-test",
			"run"
		);
		if (!existsSync(source)) continue;
		const destination = path.join(unitsDirectory, packageDirectory);
		mkdirSync(path.dirname(destination), { recursive: true });
		cpSync(source, destination, { recursive: true });
	}
}

const qualityBinary = resolveOrExit("jos-quality");
const coverageBinary = resolveOrExit("jos-coverage");
const coveragePackages = captureOutput(qualityBinary, [
	"coverage-packages",
])?.trim();
if (coveragePackages === undefined || coveragePackages === "") {
	console.error("sweep: failed to resolve coverage packages");
	process.exit(1);
}

const scoredDirectories = coveragePackages
	.split(",")
	.filter((entry) => entry.length > 0);
const packageFilters = scoredDirectories.map(
	(directory) => `--filter={./${directory}}`
);

const testEnvironment: NodeJS.ProcessEnv = {
	...process.env,
	CODE_HEALTH: "1",
	TURBO_JOS_ATTEMPT: "1",
};

const temporaryDirectory = mkdtempSync(path.join(tmpdir(), "jos-sweep-"));

const dryJson = captureOutput(
	"bunx",
	["--bun", "turbo", "run", "test", ...packageFilters, "--dry=json"],
	testEnvironment
);
if (dryJson === undefined) {
	console.error("sweep: turbo dry-run failed");
	rmSync(temporaryDirectory, { recursive: true, force: true });
	process.exit(1);
}

const dryFile = path.join(temporaryDirectory, "dry.json");
const expectedFile = path.join(temporaryDirectory, "expected.json");
writeFileSync(dryFile, dryJson, "utf8");

const expectStatus = runChecked(coverageBinary, [
	"expect",
	"--coverage-packages",
	coveragePackages,
	"--dry",
	`1/1=${dryFile}`,
	"--out",
	expectedFile,
]);
if (expectStatus !== 0) {
	rmSync(temporaryDirectory, { recursive: true, force: true });
	process.exit(expectStatus);
}

let exitStatus = 0;
const testStatus = runChecked(
	"bunx",
	[
		"--bun",
		"turbo",
		"run",
		"test",
		"--concurrency=1",
		...packageFilters,
		"--force",
		"--continue",
	],
	testEnvironment
);
if (testStatus !== 0) exitStatus = 1;

if (exitStatus === 0) {
	const unitsDirectory = path.join(temporaryDirectory, "units");
	stageUnits(scoredDirectories, unitsDirectory);
	const checkStatus = runChecked(coverageBinary, [
		"check",
		"--expected",
		expectedFile,
		"--units",
		unitsDirectory,
	]);
	if (checkStatus !== 0) exitStatus = 1;
	if (exitStatus === 0) {
		const reportStatus = runChecked(coverageBinary, [
			"report",
			"--expected",
			expectedFile,
			"--units",
			unitsDirectory,
			"--root",
			repositoryRoot,
		]);
		if (reportStatus !== 0) exitStatus = 1;
	}
}

if (exitStatus === 0) {
	const sweepStatus = runChecked(qualityBinary, ["sweep"]);
	if (sweepStatus !== 0) exitStatus = 1;
}

rmSync(temporaryDirectory, { recursive: true, force: true });
process.exit(exitStatus);
