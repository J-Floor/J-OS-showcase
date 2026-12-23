/**
 * What both mutation scripts do outside their own process: plan changes with
 * fallow, check out the last commit, and run test files there.
 */
import { spawn } from "node:child_process";
import { constants, cpSync, existsSync, readFileSync, rmSync } from "node:fs";
import { freemem } from "node:os";
import path from "node:path";

import { err, ok, type Result } from "neverthrow";

import { attempt } from "../result.ts";

import {
	type Mutant,
	type RunOutcome,
	runnable,
	type TestReport,
	type TestSource,
} from "./mutants.ts";

export const ROOT = path.resolve(import.meta.dir, "../..");
/** From a workspace package's folder. */
const RUNNER = "../../packages/config-vite/src/cli.ts";
const RUN_LIMIT_MILLISECONDS = 180_000;
/** Where the prebuilt tools are kept, `turbo-test` among them. */
const TOOLS = ".cache";

type CommandOutcome = {
	exitCode: number | null;
	stdout: string;
	stderr: string;
	isTimedOut: boolean;
};

/** Ends a command and everything it started: a change can make a test loop
 *  forever, and the runner under `bun` would go on alone. */
function killGroup(pid: number | undefined): void {
	if (pid === undefined) return;
	attempt(() => process.kill(-pid, "SIGKILL")).unwrapOr(false);
}

/** Runs a command to its end, or to its time limit, in a process group of its
 *  own: Ctrl-C reaches this process only, which then ends in good order. */
export async function run(
	command: string,
	commandArguments: string[],
	cwd: string,
	limit?: number
): Promise<CommandOutcome> {
	return await new Promise((resolve, reject) => {
		const child = spawn(command, commandArguments, {
			cwd,
			detached: true,
			stdio: ["ignore", "pipe", "pipe"],
		});
		let isTimedOut = false;
		const timer =
			limit === undefined
				? undefined
				: setTimeout(() => {
						isTimedOut = true;
						killGroup(child.pid);
					}, limit);
		let stdout = "";
		let stderr = "";
		child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
			stdout += chunk;
		});
		child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
			stderr += chunk;
		});
		child.on("error", reject);
		child.on("close", (exitCode) => {
			clearTimeout(timer);
			resolve({ exitCode, stdout, stderr, isTimedOut });
		});
	});
}

export async function output(
	command: string,
	commandArguments: string[],
	cwd: string
): Promise<Result<string, Error>> {
	const outcome = await run(command, commandArguments, cwd);
	if (outcome.exitCode === 0) return ok(outcome.stdout);
	return err(
		new Error(
			`${command} ${commandArguments.join(" ")} failed:\n${outcome.stdout}${outcome.stderr}`
		)
	);
}

type RunOptions = {
	/** The workspace package the files are in, from the root. */
	workspace: string;
	/** Stop at the first failure. */
	isBailing: boolean;
	limit?: number;
	/** Test files at the same time; one unless given. */
	jobs?: number;
};

/** Runs test files once. */
export async function runTests(
	checkout: string,
	files: string[],
	options: RunOptions
): Promise<RunOutcome> {
	const reportFile = path.join(checkout, "mutation-run.json");
	rmSync(reportFile, { force: true });
	const outcome = await run(
		"bun",
		[
			"--no-env-file",
			RUNNER,
			...files,
			"-j",
			String(options.jobs ?? 1),
			...(options.isBailing ? ["--bail", "1"] : []),
			// Our config lets some files share an environment; a change must not.
			"--isolate",
			"--silent",
			"--reporter",
			"json",
			"--outputFile",
			reportFile,
		],
		path.join(checkout, options.workspace),
		options.limit ?? RUN_LIMIT_MILLISECONDS
	);
	return {
		isTimedOut: outcome.isTimedOut,
		exitCode: outcome.exitCode,
		report: attempt(
			() => JSON.parse(readFileSync(reportFile, "utf8")) as TestReport
		).unwrapOr(undefined),
	};
}

const BYTES_PER_KIBIBYTE = 1024;

/** Memory that new work can use without swapping, in bytes. */
export function availableMemory(): number {
	const meminfo = attempt(() => readFileSync("/proc/meminfo", "utf8"));
	const kibibytes = /^MemAvailable:\s+(\d+) kB$/m.exec(
		meminfo.unwrapOr("")
	)?.[1];
	return kibibytes === undefined
		? freemem()
		: Number(kibibytes) * BYTES_PER_KIBIBYTE;
}

/** Whether a workspace package runs its tests with the runner driven here. */
export function usesOurRunner(workspace: string): boolean {
	const manifest = JSON.parse(
		readFileSync(path.join(ROOT, workspace, "package.json"), "utf8")
	) as { jos?: { tests?: { runner?: string } } };
	return manifest.jos?.tests?.runner === "turbo-test";
}

/** The test files of a workspace package, with their source. */
export async function testSources(
	workspace: string
): Promise<Result<TestSource[], Error>> {
	const directory = path.join(ROOT, workspace);
	const listed = await output(
		"git",
		["ls-files", "*.test.ts", "*.test.tsx"],
		directory
	);
	return listed.map((text) =>
		text
			.split("\n")
			.filter((file) => file !== "")
			.map((file) => ({
				file,
				source: readFileSync(path.join(directory, file), "utf8"),
			}))
	);
}

/** The changes fallow plans for modules of one workspace package, or for all
 *  of them when none is named. */
export async function planOf(
	workspace: string,
	modules: string[]
): Promise<Result<Mutant[], Error>> {
	const plan = await output(
		"bunx",
		[
			"fallow",
			"mutation",
			...(modules.length > 0 ? modules : ["--all"]),
			"--plan",
			"--no-cache",
			"--format=json",
		],
		path.join(ROOT, workspace)
	);
	return plan.andThen((text) =>
		attempt(() =>
			runnable((JSON.parse(text) as { mutants: Mutant[] }).mutants)
		)
	);
}

/** Adds a worktree of the last commit, with its packages installed. */
async function addCheckout(checkout: string): Promise<Result<string, Error>> {
	const added = await output(
		"git",
		["worktree", "add", "--detach", checkout, "HEAD"],
		ROOT
	);
	if (added.isErr()) return added;
	// The tools are large downloads; every worktree starts with the ones here.
	const tools = path.join(ROOT, TOOLS);
	if (existsSync(tools))
		cpSync(tools, path.join(checkout, TOOLS), {
			recursive: true,
			mode: constants.COPYFILE_FICLONE,
		});
	return await output("bun", ["install", "--frozen-lockfile"], checkout);
}

/** Adds a number of such worktrees to a directory and returns their paths. */
export async function addCheckouts(
	directory: string,
	count: number
): Promise<Result<string[], Error>> {
	const checkouts = Array.from({ length: count }, (_, index) =>
		path.join(directory, `checkout-${index}`)
	);
	for (const checkout of checkouts) {
		const added = await addCheckout(checkout);
		if (added.isErr()) return err(added.error);
	}
	return ok(checkouts);
}
