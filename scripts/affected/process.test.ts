import { afterEach, describe, expect, test } from "bun:test";
import {
	mkdtempSync,
	existsSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { getPriority, tmpdir } from "node:os";
import path from "node:path";

import { spawnCommand } from "./process.ts";

const PROCESS_MODULE = path.resolve(import.meta.dir, "process.ts");
const directories: string[] = [];
/** Children this file started, by pid: stopped after each test, so a failure leaves none behind. */
const startedPids: number[] = [];

afterEach(() => {
	for (const pid of startedPids.splice(0)) {
		try {
			process.kill(pid, "SIGKILL");
		} catch {
			// Already gone.
		}
	}
	while (directories.length > 0) {
		const directory = directories.pop();
		if (directory !== undefined)
			rmSync(directory, { recursive: true, force: true });
	}
});

/**
 * A runner that starts a long command in its own group, as check:affected does,
 * and reports its pid before the test signals the runner.
 */
function startRunner(): {
	runner: ReturnType<typeof Bun.spawn>;
	pidFile: string;
} {
	const directory = mkdtempSync(path.join(tmpdir(), "jos-affected-process-"));
	directories.push(directory);
	const pidFile = path.join(directory, "child.pid");
	const script = path.join(directory, "runner.ts");
	const sleepScript = `echo $$ > ${pidFile}; exec sleep 60`;
	writeFileSync(
		script,
		[
			`import { installInterruptHandler, interruption, spawnCommand } from ${JSON.stringify(PROCESS_MODULE)};`,
			"installInterruptHandler();",
			"await spawnCommand({",
			'\tname: "sleep",',
			'\tcommand: "sh",',
			`\targs: ["-c", ${JSON.stringify(sleepScript)}],`,
			'\tcwd: "/",',
			"\tcapture: true,",
			"});",
			"process.exit(interruption.isInterrupted ? interruption.exitCode : 0);",
			"",
		].join("\n")
	);
	const runner = Bun.spawn(["bun", script], {
		stdout: "ignore",
		stderr: "ignore",
	});
	return { runner, pidFile };
}

async function waitForFile(file: string): Promise<void> {
	for (let attempt = 0; attempt < 500 && !existsSync(file); attempt += 1) {
		await Bun.sleep(20);
	}
}

function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

describe("an interrupt stops the commands the runner started", () => {
	test.each([
		["SIGTERM", 143],
		["SIGHUP", 129],
	] as const)(
		"%s stops the child's group and exits 128 plus the signal number",
		async (signal, exitCode) => {
			const { runner, pidFile } = startRunner();
			await waitForFile(pidFile);
			const childPid = Number(readFileSync(pidFile, "utf8").trim());
			startedPids.push(childPid);
			runner.kill(signal);
			await runner.exited;
			expect(runner.exitCode).toBe(exitCode);
			for (
				let attempt = 0;
				attempt < 100 && isAlive(childPid);
				attempt += 1
			) {
				await Bun.sleep(20);
			}
			expect(isAlive(childPid)).toBe(false);
		}
	);
});

describe("a background command", () => {
	test("runs at a lower priority, and so does what it starts", async () => {
		const outcome = await spawnCommand({
			name: "priority",
			command: "sh",
			args: ["-c", "sleep 0.1; nice; sh -c nice"],
			cwd: process.cwd(),
			capture: true,
			isBackground: true,
		});
		const own = getPriority();
		const [direct, nested] = outcome.output.trim().split("\n").map(Number);
		expect(direct).toBeGreaterThan(own);
		expect(nested).toBe(direct);
	});
});

describe("a command that cannot start", () => {
	test.each([
		["a missing command", "jos-no-such-command", "x"],
		["a too long argument", "echo", "x".repeat(300_000)],
	])("%s resolves with an error", async (_label, command, argument) => {
		const outcome = await spawnCommand({
			name: "broken",
			command,
			args: [argument],
			cwd: process.cwd(),
			capture: true,
		});
		expect(outcome.error).toBeDefined();
	});
});
