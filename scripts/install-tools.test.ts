import { describe, expect, it } from "bun:test";
import {
	copyFileSync,
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { err, ok, type Result } from "neverthrow";

import type { ToolFetch, ToolOutcome } from "../packages/native/src/tools.ts";

import {
	allTools,
	checkUnregisteredSessionAtInstall,
	installAll,
	type Log,
	runAtInstall,
} from "./install-tools.ts";
import { SPINDLE_CONTROL_PATH } from "./spindle/locate.ts";
import {
	formatSessionRestartMessage,
	recordSpindleHookSession,
} from "./spindle/sessionMarker.ts";

function capture(): Log & { lines: string[]; warnings: string[] } {
	const lines: string[] = [];
	const warnings: string[] = [];
	return {
		lines,
		warnings,
		out: (line) => {
			lines.push(line);
		},
		warn: (line) => {
			warnings.push(line);
		},
	};
}

/** A tool whose step settles with `result`, or rejects or throws when given an Error. */
function tool(
	name: string,
	result: Result<ToolOutcome, string> | Error,
	command = `fix ${name}`
): ToolFetch {
	return {
		name,
		command,
		fetch: () => {
			if (result instanceof Error) return Promise.reject(result);
			return Promise.resolve(result);
		},
	};
}

const PRESENT: ToolOutcome = {
	status: "already there",
	line: "tsrs: already installed",
};
const INSTALLED: ToolOutcome = { status: "installed", line: "gale: installed" };
const SKIPPED: ToolOutcome = {
	status: "skipped",
	line: "solid-compiler sources changed since pinned release; run 'bun run native:build solid-compiler' (requires Rust), or push: CI builds and pins it.",
};
const NO_BUILD: ToolOutcome = {
	status: "no build here",
	line: "solid-compiler has no pinned build for win32-x64; run 'bun run native:build solid-compiler' (requires Rust)",
};

describe("installAll", () => {
	it("prints one line for each installed or skipped tool and nothing for one already there", async () => {
		const log = capture();
		await installAll(
			[
				tool("tsrs", ok(PRESENT)),
				tool("gale", ok(INSTALLED)),
				tool("solid-compiler", ok(SKIPPED)),
			],
			log
		);
		expect(log.lines).toEqual([INSTALLED.line, SKIPPED.line]);
		expect(log.warnings).toEqual([]);
	});

	it("warns once for a failed tool, naming its cause and command, and still runs the others", async () => {
		const log = capture();
		const calls: string[] = [];
		const failing: ToolFetch = {
			name: "tsrs-lint",
			command: "bun run lint:typed",
			fetch: () => {
				calls.push("tsrs-lint");
				return Promise.resolve(
					err("tsrs-lint: download failed with HTTP 404")
				);
			},
		};
		const working: ToolFetch = {
			name: "gale",
			command: "fix gale",
			fetch: () => {
				calls.push("gale");
				return Promise.resolve(ok(INSTALLED));
			},
		};
		await installAll([failing, working], log);
		expect(calls.sort()).toEqual(["gale", "tsrs-lint"]);
		expect(log.lines).toEqual([INSTALLED.line]);
		expect(log.warnings).toEqual([
			"warning: tsrs-lint: download failed with HTTP 404; run 'bun run lint:typed'",
		]);
	});

	it("turns an unexpected rejection into a warning and does not hide the other tools", async () => {
		const log = capture();
		await installAll(
			[
				tool("turbo-test", new Error("boom")),
				tool("gale", ok(INSTALLED)),
			],
			log
		);
		expect(log.lines).toEqual([INSTALLED.line]);
		expect(log.warnings).toEqual([
			"warning: turbo-test: Error: boom; run 'fix turbo-test'",
		]);
	});

	it("turns a synchronous throw inside a step into a warning and does not hide the other tools", async () => {
		const log = capture();
		const throwing: ToolFetch = {
			name: "tsrs",
			command: "fix tsrs",
			fetch: () => {
				throw new Error("sync boom");
			},
		};
		await installAll([throwing, tool("gale", ok(INSTALLED))], log);
		expect(log.lines).toEqual([INSTALLED.line]);
		expect(log.warnings).toEqual([
			"warning: tsrs: Error: sync boom; run 'fix tsrs'",
		]);
	});

	it("prints each tool's line exactly once", async () => {
		const log = capture();
		await installAll(
			[
				tool(
					"tsrs",
					ok({ status: "installed", line: "tsrs: installed" })
				),
				tool(
					"tsrs-lint",
					ok({ status: "installed", line: "tsrs-lint: installed" })
				),
				tool("gale", ok(SKIPPED)),
			],
			log
		);
		expect(log.lines).toEqual([
			"tsrs: installed",
			"tsrs-lint: installed",
			SKIPPED.line,
		]);
	});
});

describe("installAll result", () => {
	it("is complete when every tool is in place or has no build for this platform", async () => {
		const log = capture();
		const result = await installAll(
			[
				tool("tsrs", ok(PRESENT)),
				tool("gale", ok(INSTALLED)),
				tool("solid-compiler", ok(NO_BUILD)),
			],
			log
		);
		expect(result).toBe("complete");
		expect(log.lines).toEqual([INSTALLED.line, NO_BUILD.line]);
	});

	it("is incomplete when a tool's pin does not match its sources or has no release", async () => {
		const log = capture();
		expect(
			await installAll([tool("solid-compiler", ok(SKIPPED))], log)
		).toBe("incomplete");
	});

	it("is incomplete when a tool fails", async () => {
		const log = capture();
		expect(
			await installAll([tool("gale", err("gale: HTTP 500"))], log)
		).toBe("incomplete");
	});
});

describe("runAtInstall", () => {
	it("makes no request, prints nothing and resolves skipped when JOS_SKIP_TOOL_FETCH is 1", async () => {
		const log = capture();
		let isLoaded = false;
		const result = await runAtInstall(
			{ JOS_SKIP_TOOL_FETCH: "1" },
			() => {
				isLoaded = true;
				return Promise.resolve([tool("gale", ok(INSTALLED))]);
			},
			log
		);
		expect(result).toBe("skipped");
		expect(isLoaded).toBe(false);
		expect(log.lines).toEqual([]);
		expect(log.warnings).toEqual([]);
	});

	it("warns and resolves incomplete, never rejects, when the tools cannot load", async () => {
		const log = capture();
		const result = await runAtInstall(
			{},
			() => Promise.reject(new Error("Cannot find package 'neverthrow'")),
			log
		);
		expect(result).toBe("incomplete");
		expect(log.lines).toEqual([]);
		expect(log.warnings).toEqual([
			"warning: tools were not fetched: Error: Cannot find package 'neverthrow'; run 'bun run native:fetch'",
		]);
	});

	it("installs every tool when the variable is unset, and resolves its result", async () => {
		const log = capture();
		const result = await runAtInstall(
			{},
			() => Promise.resolve([tool("gale", ok(INSTALLED))]),
			log
		);
		expect(log.lines).toEqual([INSTALLED.line]);
		expect(result).toBe("complete");
	});
});

describe("the postinstall script", () => {
	it("exits 0 with a warning when nothing it needs is installed", () => {
		const work = mkdtempSync(join(tmpdir(), "install-tools-"));
		const script = join(work, "install-tools.ts");
		copyFileSync(join(import.meta.dirname, "install-tools.ts"), script);

		const stepOutput = join(work, "step-output");
		const outcome = Bun.spawnSync(
			[process.execPath, "--no-install", script],
			{
				cwd: work,
				env: { PATH: process.env.PATH, GITHUB_OUTPUT: stepOutput },
			}
		);
		const reported = readFileSync(stepOutput, "utf8");
		rmSync(work, { recursive: true, force: true });

		expect(outcome.exitCode).toBe(0);
		expect(outcome.stderr.toString()).toContain("warning: ");
		expect(reported).toBe("tools-complete=false\n");
	});

	it("writes nothing to the step output when JOS_SKIP_TOOL_FETCH is 1", () => {
		const work = mkdtempSync(join(tmpdir(), "install-tools-"));
		const script = join(work, "install-tools.ts");
		copyFileSync(join(import.meta.dirname, "install-tools.ts"), script);

		const stepOutput = join(work, "step-output");
		const outcome = Bun.spawnSync(
			[process.execPath, "--no-install", script],
			{
				cwd: work,
				env: {
					PATH: process.env.PATH,
					GITHUB_OUTPUT: stepOutput,
					JOS_SKIP_TOOL_FETCH: "1",
				},
			}
		);
		const isWritten = existsSync(stepOutput);
		rmSync(work, { recursive: true, force: true });

		expect(outcome.exitCode).toBe(0);
		expect(isWritten).toBe(false);
	});

	it("includes spindle, spindle-plugins, legacy-plugins, and harness statusline steps in allTools", async () => {
		const tools = await allTools();
		const names = tools.map((entry) => entry.name);
		expect(names).toContain("spindle");
		expect(names).toContain("spindle-plugins");
		expect(names).toContain("legacy-plugins");
		expect(names).toContain("agy-statusline");
		expect(names).toContain("codex-statusline");
	});

	it("blocks postinstall when an unhooked agent session runs it, unless skipped or registered", async () => {
		const work = mkdtempSync(join(tmpdir(), "install-session-gate-"));
		writeFileSync(join(work, SPINDLE_CONTROL_PATH), "\n");

		const skippedLog = capture();
		expect(
			await checkUnregisteredSessionAtInstall(
				work,
				{
					JOS_SKIP_TOOL_FETCH: "1",
					ANTIGRAVITY_CONVERSATION_ID: "agy-unhooked",
				},
				skippedLog
			)
		).toBe(false);
		expect(skippedLog.warnings).toEqual([]);

		const blockedLog = capture();
		const copied: string[] = [];
		expect(
			await checkUnregisteredSessionAtInstall(
				work,
				{ ANTIGRAVITY_CONVERSATION_ID: "agy-unhooked" },
				blockedLog,
				{
					copyToClipboard: (text) => {
						copied.push(text);
						return true;
					},
				}
			)
		).toBe(true);
		expect(copied).toHaveLength(1);
		expect(blockedLog.warnings).toHaveLength(1);
		expect(blockedLog.warnings[0]).toContain(
			formatSessionRestartMessage("agy", work, {
				copiedToClipboard: true,
			})
		);

		recordSpindleHookSession(work, "agy", "agy-unhooked");
		const registeredLog = capture();
		expect(
			await checkUnregisteredSessionAtInstall(
				work,
				{ ANTIGRAVITY_CONVERSATION_ID: "agy-unhooked" },
				registeredLog,
				{ copyToClipboard: () => false }
			)
		).toBe(false);
		expect(registeredLog.warnings).toEqual([]);

		rmSync(work, { recursive: true, force: true });
	});
});
