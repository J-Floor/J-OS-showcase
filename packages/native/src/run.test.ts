import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
	chmodSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { err, ok } from "neverthrow";

import { runTool, spawnTool, type RunDeps, type SpawnOutcome } from "./run.js";

const NOT_RUN: SpawnOutcome = { status: 0, signal: null };

type Call = { binary: string; args: readonly string[]; cwd: string };

/** Deps whose spawn records its call and returns `outcome`. */
function fakeDeps(outcome: SpawnOutcome = NOT_RUN) {
	const calls: Call[] = [];
	const deps: RunDeps = {
		resolve: () => ok("/checked/jos-quality"),
		spawn: (binary, args, cwd) => {
			calls.push({ binary, args, cwd });
			return outcome;
		},
		cwd: "/work/packages/design-system",
	};
	return { deps, calls };
}

describe("runTool", () => {
	it.each([0, 1, 3])("passes exit code %i on", (code) => {
		const { deps } = fakeDeps({ status: code, signal: null });

		expect(runTool("jos-quality", ["dry"], deps)).toEqual({
			exitCode: code,
		});
	});

	it("passes arguments and the caller's working directory unchanged", () => {
		const { deps, calls } = fakeDeps();

		runTool("jos-quality", ["--repo", "../..", "icons-check"], deps);

		expect(calls).toEqual([
			{
				binary: "/checked/jos-quality",
				args: ["--repo", "../..", "icons-check"],
				cwd: "/work/packages/design-system",
			},
		]);
	});

	it("prints the resolver's message and exits 2 when no checked binary exists", () => {
		const message =
			"jos-quality has no pinned release yet; run 'bun run native:build jos-quality'";
		const { deps, calls } = fakeDeps();
		deps.resolve = () => err(message);

		expect(runTool("jos-quality", ["dry"], deps)).toEqual({
			exitCode: 2,
			message,
		});
		expect(calls).toEqual([]);
	});

	it("exits 2 with a message when the process cannot start", () => {
		const { deps } = fakeDeps({
			status: null,
			signal: null,
			error: new Error("spawnSync /checked/jos-quality ENOENT"),
		});

		expect(runTool("jos-quality", ["dry"], deps)).toEqual({
			exitCode: 2,
			message:
				"jos-quality could not start: spawnSync /checked/jos-quality ENOENT",
		});
	});

	it("never exits 0 when the process is ended by a signal", () => {
		const { deps } = fakeDeps({ status: null, signal: "SIGKILL" });

		expect(runTool("jos-quality", ["dry"], deps)).toEqual({
			exitCode: 2,
			message: "jos-quality was ended by signal SIGKILL",
		});
	});

	it("prints a usage line and exits 2 when no tool is named", () => {
		const { deps, calls } = fakeDeps();

		const outcome = runTool(undefined, [], deps);

		expect(outcome.exitCode).toBe(2);
		expect(outcome.message).toStartWith("usage: ");
		expect(calls).toEqual([]);
	});
});

describe("spawnTool", () => {
	let work: string;

	beforeEach(() => {
		work = mkdtempSync(join(tmpdir(), "native-run-"));
	});

	afterEach(() => {
		rmSync(work, { recursive: true, force: true });
	});

	/** A shell script that runs `body`, written as an executable in `work`. */
	function fakeExecutable(name: string, body: string): string {
		const path = join(work, name);
		writeFileSync(path, `#!/bin/sh\n${body}\n`);
		chmodSync(path, 0o755);
		return path;
	}

	it("runs a real fake tool in the caller's directory with its arguments", () => {
		const binary = fakeExecutable(
			"tool",
			'printf "%s|%s\\n" "$PWD" "$*" > "$PWD/seen.txt"; exit 3'
		);
		const cwd = join(work, "caller");
		mkdirSync(cwd);

		const outcome = runTool("tool", ["--repo", "../..", "icons-check"], {
			resolve: () => ok(binary),
			spawn: spawnTool,
			cwd,
		});

		expect(outcome).toEqual({ exitCode: 3 });
		expect(readFileSync(join(cwd, "seen.txt"), "utf8")).toBe(
			`${cwd}|--repo ../.. icons-check\n`
		);
	});

	it("exits 2 when a real fake tool is killed by a signal", () => {
		const binary = fakeExecutable("killed", 'kill -KILL "$$"');

		const outcome = runTool("killed", [], {
			resolve: () => ok(binary),
			spawn: spawnTool,
			cwd: work,
		});

		expect(outcome.exitCode).toBe(2);
		expect(outcome.message).toBe("killed was ended by signal SIGKILL");
	});

	it("exits 2 when the file cannot be started", () => {
		const outcome = runTool("missing", [], {
			resolve: () => ok(join(work, "does-not-exist")),
			spawn: spawnTool,
			cwd: work,
		});

		expect(outcome.exitCode).toBe(2);
		expect(outcome.message).toStartWith("missing could not start: ");
	});
});
