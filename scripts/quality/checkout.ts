/**
 * What both mutation scripts do outside their own process: plan changes with
 * fallow, check out the last commit, and run test files there.
 */
import { spawn } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";

import { err, ok, type Result } from "neverthrow";

import { attempt } from "../result.ts";

import {
	type Mutant,
	type RunOutcome,
	runnable,
	type TestReport,
} from "./mutants.ts";

export const ROOT = path.resolve(import.meta.dir, "../..");
/** From a workspace package's folder. */
const RUNNER = "../../packages/config-vite/src/cli.ts";
const RUN_LIMIT_MILLISECONDS = 180_000;

type CommandOutcome = {
	exitCode: number | null;
	stdout: string;
	stderr: string;
	isTimedOut: boolean;
};

/** Runs a command to its end, or to its time limit. */
async function run(
	command: string,
	commandArguments: string[],
	cwd: string,
	limit?: number
): Promise<CommandOutcome> {
	return await new Promise((resolve, reject) => {
		const child = spawn(command, commandArguments, {
			cwd,
			timeout: limit,
			killSignal: "SIGKILL",
			stdio: ["ignore", "pipe", "pipe"],
		});
		let stdout = "";
		let stderr = "";
		child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
			stdout += chunk;
		});
		child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
			stderr += chunk;
		});
		child.on("error", reject);
		child.on("close", (exitCode, signal) => {
			resolve({
				exitCode,
				stdout,
				stderr,
				isTimedOut: signal === "SIGKILL",
			});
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
			"1",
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

/** The changes fallow plans for the modules of one workspace package. */
export async function planOf(
	workspace: string,
	modules: string[]
): Promise<Result<Mutant[], Error>> {
	const plan = await output(
		"bunx",
		[
			"fallow",
			"mutation",
			...modules,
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
