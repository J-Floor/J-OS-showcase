/**
 * Runs the pinned turbo-test binary for the caller's workspace package.
 * Enables Vite module mode for packages with a Vite/Vitest config and writes
 * jos-test-run/2 run units under `.turbo-test/run/` when `CODE_HEALTH=1`.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism, totalmem } from "node:os";
import path from "node:path";

import {
	describeRunnerFetchError,
	ensureTurboTestBinary,
	REPOSITORY_ROOT,
} from "./fetch.ts";

const TOOL_ERROR_EXIT = 2;
const BYTES_PER_KIB = 1024;
const PER_WORKER_BYTES_COVERAGE = 629_145_600;
const PER_WORKER_BYTES_STANDARD = 440_401_920;
const MINIMUM_WORKER_FLOOR = 2;
const LINUX_AVAILABLE_BUDGET_RATIO = 0.6;
const NON_LINUX_TOTAL_BUDGET_RATIO = 0.55;
const VITE_CONFIG_FILES = [
	"vite.config.ts",
	"vite.config.js",
	"vite.config.mts",
	"vitest.config.ts",
	"vitest.config.js",
	"vitest.config.mts",
];

type PackageMetadata = {
	name: string | undefined;
	isCoverageScored: boolean;
};

function readPackageMetadata(packageDirectory: string): PackageMetadata {
	const manifestPath = path.join(packageDirectory, "package.json");
	if (!existsSync(manifestPath)) {
		return { name: undefined, isCoverageScored: false };
	}
	const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<
		string,
		unknown
	>;
	const name = typeof parsed.name === "string" ? parsed.name : undefined;
	const jos =
		parsed.jos !== null && typeof parsed.jos === "object"
			? (parsed.jos as Record<string, unknown>)
			: undefined;
	const tests =
		jos?.tests !== null && typeof jos?.tests === "object"
			? (jos.tests as Record<string, unknown>)
			: undefined;
	return { name, isCoverageScored: tests?.coverage === true };
}

function hasViteConfiguration(packageDirectory: string): boolean {
	return VITE_CONFIG_FILES.some((filename) =>
		existsSync(path.join(packageDirectory, filename))
	);
}

const requireFromConfig = createRequire(import.meta.url);

function resolveChaiEntry(): string {
	const packageJson = requireFromConfig.resolve("chai/package.json");
	return path.join(path.dirname(packageJson), "index.js");
}

function applyCodeHealthEnvironment(
	packageDirectory: string,
	environment: NodeJS.ProcessEnv
): void {
	if (
		environment.CODE_HEALTH !== "1" ||
		environment.TURBO_JOS_RUN !== undefined
	) {
		return;
	}
	const metadata = readPackageMetadata(packageDirectory);
	if (!metadata.isCoverageScored) return;

	const runDirectory = path.join(packageDirectory, ".turbo-test", "run");
	rmSync(runDirectory, { recursive: true, force: true });
	mkdirSync(runDirectory, { recursive: true });
	environment.TURBO_JOS_RUN = runDirectory;
	environment.TURBO_JOS_REPO_ROOT = REPOSITORY_ROOT;
	if (metadata.name !== undefined) {
		environment.TURBO_JOS_PACKAGE = metadata.name;
	}
	environment.TURBO_JOS_ATTEMPT =
		environment.TURBO_JOS_ATTEMPT ?? environment.GITHUB_RUN_ATTEMPT ?? "1";
	if (
		environment.TURBO_JOS_GIT_SHA === undefined &&
		environment.GITHUB_SHA !== undefined
	) {
		environment.TURBO_JOS_GIT_SHA = environment.GITHUB_SHA;
	}
}

function readMemoryBudgetBytes(): number {
	if (process.platform === "linux" && existsSync("/proc/meminfo")) {
		const meminfo = readFileSync("/proc/meminfo", "utf8");
		const match = /^MemAvailable:\s+(\d+)\s+kB$/m.exec(meminfo);
		if (match?.[1] !== undefined) {
			return Math.floor(
				Number(match[1]) * BYTES_PER_KIB * LINUX_AVAILABLE_BUDGET_RATIO
			);
		}
	}
	return Math.floor(totalmem() * NON_LINUX_TOTAL_BUDGET_RATIO);
}

function defaultMemorySafeJobs(isCoverage: boolean): number | undefined {
	const cpus = availableParallelism();
	const perWorker = isCoverage
		? PER_WORKER_BYTES_COVERAGE
		: PER_WORKER_BYTES_STANDARD;
	const maxByMemory = Math.max(
		Math.min(cpus, MINIMUM_WORKER_FLOOR),
		Math.floor(readMemoryBudgetBytes() / perWorker)
	);
	return maxByMemory < cpus ? maxByMemory : undefined;
}

function buildRunnerEnvironment(packageDirectory: string): NodeJS.ProcessEnv {
	const environment: NodeJS.ProcessEnv = { ...process.env };
	environment.TURBO_CHAI ??= resolveChaiEntry();
	if (environment.TURBO_NODE_EXECUTABLE === undefined) {
		const nodeBinary = Bun.which("node");
		if (nodeBinary !== null) {
			environment.TURBO_NODE_EXECUTABLE = nodeBinary;
		}
	}
	if (
		environment.TURBO_VITE_MODULES === undefined &&
		hasViteConfiguration(packageDirectory)
	) {
		environment.TURBO_VITE_MODULES = "1";
	}
	applyCodeHealthEnvironment(packageDirectory, environment);
	if (environment.TURBO_JOBS === undefined) {
		const safeJobs = defaultMemorySafeJobs(
			environment.TURBO_JOS_RUN !== undefined
		);
		if (safeJobs !== undefined) {
			environment.TURBO_JOBS = String(safeJobs);
		}
	}
	return environment;
}

const binaryResult = await ensureTurboTestBinary(REPOSITORY_ROOT, {
	onStatus: (message) => {
		console.error(`turbo-test: ${message}`);
	},
});

if (binaryResult.isErr()) {
	console.error(
		`turbo-test: ${describeRunnerFetchError(binaryResult.error)}`
	);
	process.exit(TOOL_ERROR_EXIT);
}

const packageDirectory = process.cwd();
const environment = buildRunnerEnvironment(packageDirectory);
const outcome = spawnSync(binaryResult.value, process.argv.slice(2), {
	cwd: packageDirectory,
	env: environment,
	stdio: "inherit",
});

if (outcome.error !== undefined) {
	console.error(
		`turbo-test: failed to execute ${binaryResult.value}: ${outcome.error.message}`
	);
	process.exit(TOOL_ERROR_EXIT);
}

process.exit(outcome.status ?? TOOL_ERROR_EXIT);
