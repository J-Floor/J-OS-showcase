/**
 * Runs a workspace Rust binary (`jos-quality` or `jos-coverage`) from its
 * checked file, with the caller's working directory and arguments,
 * and passes its exit code on.
 *
 *   bun packages/native/src/run.ts <tool> [args...]
 *
 * The file comes from `checkedSourceBinary`, which accepts only a pinned
 * download or a local build that matches its record. When there is none, the
 * message says what to do and the exit code is 2. Nothing is built here.
 */
import { spawnSync } from "node:child_process";

import type { Result } from "neverthrow";

import { checkedSourceBinary } from "./index.js";

const FAILED_EXIT = 2;
const USAGE = "usage: bun packages/native/src/run.ts <tool> [args...]";

export type SpawnOutcome = {
	status: number | null;
	signal: string | null;
	error?: Error | undefined;
};

export type RunDeps = {
	resolve: (name: string) => Result<string, string>;
	spawn: (
		binary: string,
		args: readonly string[],
		cwd: string
	) => SpawnOutcome;
	cwd: string;
};

/** What to print to stderr (when set) and the exit code to end with. */
export type RunOutcome = { exitCode: number; message?: string };

/** Runs `name` from its checked file. Never throws; every failure is exit 2. */
export function runTool(
	name: string | undefined,
	args: readonly string[],
	deps: RunDeps
): RunOutcome {
	if (name === undefined || name === "") {
		return { exitCode: FAILED_EXIT, message: USAGE };
	}
	const binary = deps.resolve(name);
	if (binary.isErr()) return { exitCode: FAILED_EXIT, message: binary.error };
	const outcome = deps.spawn(binary.value, args, deps.cwd);
	if (outcome.error !== undefined) {
		return {
			exitCode: FAILED_EXIT,
			message: `${name} could not start: ${outcome.error.message}`,
		};
	}
	if (outcome.status === null) {
		return {
			exitCode: FAILED_EXIT,
			message: `${name} was ended by signal ${outcome.signal ?? "unknown"}`,
		};
	}
	return { exitCode: outcome.status };
}

/** Starts `binary` with `args` in `cwd`, its output on this process's. */
export function spawnTool(
	binary: string,
	args: readonly string[],
	cwd: string
): SpawnOutcome {
	const result = spawnSync(binary, [...args], { cwd, stdio: "inherit" });
	return {
		status: result.status,
		signal: result.signal,
		error: result.error,
	};
}

if (import.meta.main) {
	const [name, ...args] = process.argv.slice(2);
	const outcome = runTool(name, args, {
		resolve: (tool) => checkedSourceBinary(tool),
		spawn: spawnTool,
		cwd: process.cwd(),
	});
	if (outcome.message !== undefined) console.error(outcome.message);
	process.exit(outcome.exitCode);
}
