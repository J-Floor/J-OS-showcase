/**
 * Process handling for `check:affected`: each command runs in its own process
 * group, so an interrupt can stop everything it started. Nothing else runs here.
 */
import { type ChildProcess, spawn as spawnChild } from "node:child_process";
import { constants as osConstants, setPriority } from "node:os";

import { Result } from "neverthrow";

import type { CommandOutcome, CommandSpec } from "./run.ts";

const KILL_AFTER_MILLISECONDS = 3000;
const DEFAULT_BASE_REFERENCE = "origin/main";

/** Signals that stop the run the way an interrupt does. */
const INTERRUPT_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
/** The shell's convention for a process ended by a signal. */
const SIGNALLED_EXIT_BASE = 128;

/**
 * Set when the user interrupts; a run that sees it stops and records nothing.
 * `exitCode` is the status to end with: 128 plus the number of the signal.
 */
export const interruption: { isInterrupted: boolean; exitCode: number } = {
	isInterrupted: false,
	exitCode: SIGNALLED_EXIT_BASE,
};
const liveChildren = new Set<ChildProcess>();

/** The git reference that `--affected` compares with: the environment's, else the default. */
export function turboBaseReference(): string {
	return process.env.TURBO_SCM_BASE ?? DEFAULT_BASE_REFERENCE;
}

/** The environment of every command: the process's own, with the turbo base for `--affected`. */
export function commandEnvironment(): NodeJS.ProcessEnv {
	return {
		...process.env,
		TURBO_SCM_BASE: turboBaseReference(),
	};
}

/** Lowers the priority of a command that has just started: what it starts later inherits it. */
function lowerPriority(child: ChildProcess): void {
	const pid = child.pid;
	if (pid === undefined) return;
	Result.fromThrowable(
		() => {
			setPriority(pid, osConstants.priority.PRIORITY_LOW);
		},
		() => "already gone, or not allowed"
	)().unwrapOr(undefined);
}

function signalGroup(child: ChildProcess, signal: NodeJS.Signals): void {
	const pid = child.pid;
	if (pid === undefined) return;
	Result.fromThrowable(
		() => process.kill(-pid, signal),
		() => "already gone"
	)().unwrapOr(false);
}

/** On interrupt, terminal hangup or termination: stop every running command's group, then force it after a short wait. */
export function installInterruptHandler(): void {
	for (const signal of INTERRUPT_SIGNALS) {
		process.on(signal, () => {
			interruption.isInterrupted = true;
			interruption.exitCode =
				SIGNALLED_EXIT_BASE + osConstants.signals[signal];
			for (const child of liveChildren) signalGroup(child, "SIGTERM");
			const killer = setTimeout(() => {
				for (const child of liveChildren) signalGroup(child, "SIGKILL");
			}, KILL_AFTER_MILLISECONDS);
			killer.unref();
		});
	}
}

/** Starts a command in a process group of its own. An error for one that cannot start, such as a too long argument list. */
function startChild(spec: CommandSpec): Result<ChildProcess, string> {
	return Result.fromThrowable(
		() =>
			spawnChild(spec.command, spec.args, {
				cwd: spec.cwd,
				env: spec.env ?? commandEnvironment(),
				stdio: spec.capture
					? ["ignore", "pipe", "pipe"]
					: ["ignore", "inherit", "inherit"],
				detached: process.platform !== "win32",
			}),
		(failure) => String(failure)
	)();
}

/** Runs one command and resolves with its outcome; it never rejects. */
export function spawnCommand(spec: CommandSpec): Promise<CommandOutcome> {
	const started = Date.now();
	return new Promise((resolve) => {
		const spawned = startChild(spec);
		if (spawned.isErr()) {
			resolve({
				status: null,
				signal: null,
				error: spawned.error,
				output: "",
				milliseconds: Date.now() - started,
			});
			return;
		}
		const child = spawned.value;
		let output = "";
		let error: string | undefined;
		liveChildren.add(child);
		if (spec.isBackground === true) lowerPriority(child);
		if (interruption.isInterrupted) signalGroup(child, "SIGTERM");
		function collect(chunk: Buffer): void {
			output += chunk.toString("utf8");
		}
		child.stdout?.on("data", collect);
		child.stderr?.on("data", collect);
		child.on("error", (failure) => {
			error = failure.message;
		});
		child.on("close", (status, signal) => {
			liveChildren.delete(child);
			resolve({
				status,
				signal,
				error,
				output,
				milliseconds: Date.now() - started,
			});
		});
	});
}
