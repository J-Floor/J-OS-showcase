import { afterEach, describe, expect, test } from "bun:test";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import {
	AGY_STATUSLINE_WRAPPER_NAME,
	AGY_WRAPPED_CONFIG_NAME,
	ensureAgyStatusline,
} from "./agyStatusline.ts";
import { SPINDLE_CONTROL_PATH } from "./locate.ts";
import { FILE_MODE_MASK, PRIVATE_FILE_MODE } from "./statuslineShared.ts";

const temporaryRoots: string[] = [];

function makeTemporaryRoot(): string {
	const root = mkdtempSync(path.join(tmpdir(), "jos-agy-statusline-"));
	temporaryRoots.push(root);
	return realpathSync(root);
}

function makeExecutableScript(filePath: string, body: string): void {
	mkdirSync(path.dirname(filePath), { recursive: true });
	writeFileSync(filePath, `#!/bin/sh\n${body}\n`);
	chmodSync(filePath, 0o755);
}

afterEach(() => {
	while (temporaryRoots.length > 0) {
		const directory = temporaryRoots.pop();
		if (directory !== undefined) {
			rmSync(directory, { recursive: true, force: true });
		}
	}
});

describe("ensureAgyStatusline", () => {
	test("fast-skips with zero writes when agy is not installed and config dir is absent", () => {
		const home = makeTemporaryRoot();
		const result = ensureAgyStatusline({
			home,
			env: {},
			which: () => null,
		});
		expect(result).toEqual({
			ok: true,
			changed: false,
			skipped: true,
			settingsPath: path.join(
				home,
				".gemini",
				"antigravity-cli",
				"settings.json"
			),
		});
		expect(existsSync(path.join(home, ".gemini"))).toBe(false);
	});

	test("wires fresh settings.json with stack_with_default: true, preserves 0o600 mode and unrelated keys", () => {
		const home = makeTemporaryRoot();
		const agyDirectory = path.join(home, ".gemini", "antigravity-cli");
		const settingsPath = path.join(agyDirectory, "settings.json");
		mkdirSync(agyDirectory, { recursive: true });
		writeFileSync(
			settingsPath,
			`${JSON.stringify({ theme: "dark", telemetry: false }, null, 2)}\n`,
			{ mode: PRIVATE_FILE_MODE }
		);

		const result = ensureAgyStatusline({
			home,
			env: {},
			which: (binary) => (binary === "agy" ? "/usr/local/bin/agy" : null),
			runtime: process.execPath,
			platform: "linux",
		});
		expect(result).toEqual({
			ok: true,
			changed: true,
			skipped: false,
			settingsPath,
		});

		const wrapperPath = path.join(
			agyDirectory,
			AGY_STATUSLINE_WRAPPER_NAME
		);
		expect(existsSync(wrapperPath)).toBe(true);
		expect(statSync(settingsPath).mode & FILE_MODE_MASK).toBe(
			PRIVATE_FILE_MODE
		);

		const updated = JSON.parse(readFileSync(settingsPath, "utf8")) as {
			theme: string;
			telemetry: boolean;
			statusLine: {
				type: string;
				command: string;
				enabled: boolean;
				stack_with_default: boolean;
			};
		};
		expect(updated.theme).toBe("dark");
		expect(updated.telemetry).toBe(false);
		expect(updated.statusLine).toEqual({
			type: "command",
			command: `'${process.execPath}' '${wrapperPath}'`,
			enabled: true,
			stack_with_default: true,
		});
	});

	test("wraps an existing custom statusLine.command without losing it and is a zero-write no-op on 2nd run", () => {
		const home = makeTemporaryRoot();
		const agyDirectory = path.join(home, ".gemini", "antigravity-cli");
		const settingsPath = path.join(agyDirectory, "settings.json");
		mkdirSync(agyDirectory, { recursive: true });
		const originalCommand = "'/usr/bin/node' '/opt/my-statusline.cjs'";
		writeFileSync(
			settingsPath,
			JSON.stringify({
				statusLine: {
					type: "command",
					command: originalCommand,
					enabled: true,
					customFlag: "keep-me",
				},
			}),
			{ mode: PRIVATE_FILE_MODE }
		);

		const first = ensureAgyStatusline({
			home,
			env: {},
			which: () => null,
			runtime: process.execPath,
			platform: "linux",
		});
		expect(first).toEqual({
			ok: true,
			changed: true,
			skipped: false,
			settingsPath,
		});

		const wrapped = JSON.parse(
			readFileSync(
				path.join(agyDirectory, AGY_WRAPPED_CONFIG_NAME),
				"utf8"
			)
		) as { command: string };
		expect(wrapped.command).toBe(originalCommand);

		const updated = JSON.parse(readFileSync(settingsPath, "utf8")) as {
			statusLine: Record<string, unknown>;
		};
		expect(updated.statusLine.customFlag).toBe("keep-me");
		expect(updated.statusLine.stack_with_default).toBeUndefined();
		expect(String(updated.statusLine.command)).toContain(
			AGY_STATUSLINE_WRAPPER_NAME
		);

		// Pin mtime to prove second run performs zero writes.
		const sentinelTime = 1_700_000_000;
		const wrapperPath = path.join(
			agyDirectory,
			AGY_STATUSLINE_WRAPPER_NAME
		);
		utimesSync(settingsPath, sentinelTime, sentinelTime);
		utimesSync(wrapperPath, sentinelTime, sentinelTime);

		const second = ensureAgyStatusline({
			home,
			env: {},
			which: () => null,
			runtime: process.execPath,
			platform: "linux",
		});
		expect(second).toEqual({
			ok: true,
			changed: false,
			skipped: false,
			settingsPath,
		});
		expect(Math.floor(statSync(settingsPath).mtimeMs / 1000)).toBe(
			sentinelTime
		);
		expect(Math.floor(statSync(wrapperPath).mtimeMs / 1000)).toBe(
			sentinelTime
		);
	});

	test("refuses to clobber malformed settings.json", () => {
		const home = makeTemporaryRoot();
		const agyDirectory = path.join(home, ".gemini", "antigravity-cli");
		const settingsPath = path.join(agyDirectory, "settings.json");
		mkdirSync(agyDirectory, { recursive: true });
		writeFileSync(settingsPath, "{ invalid json");

		const result = ensureAgyStatusline({
			home,
			env: {},
			which: () => null,
		});
		expect(result.ok).toBe(false);
		expect(readFileSync(settingsPath, "utf8")).toBe("{ invalid json");
		expect(
			existsSync(path.join(agyDirectory, AGY_STATUSLINE_WRAPPER_NAME))
		).toBe(false);
	});

	test("generated wrapper invokes spindle statusline --wrap-command in a Spindle repo and original command directly in a non-Spindle repo", () => {
		const root = makeTemporaryRoot();
		const home = path.join(root, "home");
		const agyDirectory = path.join(home, ".gemini", "antigravity-cli");
		mkdirSync(agyDirectory, { recursive: true });

		const originalStatusline = path.join(root, "orig-statusline.sh");
		makeExecutableScript(
			originalStatusline,
			'body=$(cat); printf "ORIG:%s\\n" "$body"'
		);

		writeFileSync(
			path.join(agyDirectory, "settings.json"),
			JSON.stringify({
				statusLine: {
					type: "command",
					command: originalStatusline,
					enabled: true,
				},
			})
		);

		const configured = ensureAgyStatusline({
			home,
			env: {},
			which: () => null,
			runtime: process.execPath,
			platform: "linux",
		});
		expect(configured.ok).toBe(true);

		const wrapperPath = path.join(
			agyDirectory,
			AGY_STATUSLINE_WRAPPER_NAME
		);

		// Spindle repo: invokes .cache/spindle/current statusline --wrap-command <orig>.
		const spindleRepository = path.join(root, "spindle-repo");
		mkdirSync(path.join(spindleRepository, "src"), { recursive: true });
		writeFileSync(path.join(spindleRepository, SPINDLE_CONTROL_PATH), "\n");
		const fakeSpindle = path.join(
			spindleRepository,
			".cache",
			"spindle",
			"current"
		);
		makeExecutableScript(
			fakeSpindle,
			'body=$(cat); printf "SPINDLE:%s|CWD=%s|IN=%s\\n" "$*" "$(pwd)" "$body"'
		);

		const spindlePayload = JSON.stringify({
			workspace: { current_dir: path.join(spindleRepository, "src") },
		});
		const inSpindle = Bun.spawnSync([process.execPath, wrapperPath], {
			cwd: root,
			env: { PATH: process.env.PATH ?? "" },
			stdin: Buffer.from(spindlePayload),
			stdout: "pipe",
			stderr: "pipe",
		});
		expect(inSpindle.exitCode).toBe(0);
		expect(inSpindle.stdout.toString()).toBe(
			`SPINDLE:statusline --wrap-command ${originalStatusline}|CWD=${path.join(spindleRepository, "src")}|IN=${spindlePayload}\n`
		);

		// Non-Spindle repo: bypasses spindle and runs original command directly.
		const plainRepository = path.join(root, "plain-repo");
		mkdirSync(path.join(plainRepository, ".git"), { recursive: true });
		const plainPayload = JSON.stringify({ cwd: plainRepository });
		const inPlain = Bun.spawnSync([process.execPath, wrapperPath], {
			cwd: root,
			env: { PATH: process.env.PATH ?? "" },
			stdin: Buffer.from(plainPayload),
			stdout: "pipe",
			stderr: "pipe",
		});
		expect(inPlain.exitCode).toBe(0);
		expect(inPlain.stdout.toString()).toBe(`ORIG:${plainPayload}\n`);

		// Recursion guard exits cleanly with empty output when sentinel env is set.
		const recursive = Bun.spawnSync([process.execPath, wrapperPath], {
			cwd: root,
			env: {
				PATH: process.env.PATH ?? "",
				SPINDLE_STATUSLINE_WRAPPER_ACTIVE: "1",
			},
			stdin: Buffer.from(plainPayload),
			stdout: "pipe",
			stderr: "pipe",
		});
		expect(recursive.exitCode).toBe(0);
		expect(recursive.stdout.toString()).toBe("");
	});

	test("honors ANTIGRAVITY_APP_DATA_DIR and treats quoted spindle statusline commands as already configured", () => {
		const root = makeTemporaryRoot();
		const customDirectory = path.join(root, "custom-agy-data");
		const settingsPath = path.join(customDirectory, "settings.json");
		mkdirSync(customDirectory, { recursive: true });
		writeFileSync(
			settingsPath,
			JSON.stringify({
				statusLine: {
					type: "command",
					command: "'/usr/local/bin/spindle' statusline",
					enabled: true,
				},
			})
		);

		const result = ensureAgyStatusline({
			home: path.join(root, "unused-home"),
			env: { ANTIGRAVITY_APP_DATA_DIR: customDirectory },
			which: () => null,
		});
		expect(result).toEqual({
			ok: true,
			changed: false,
			skipped: false,
			settingsPath,
		});
		expect(
			existsSync(path.join(customDirectory, AGY_STATUSLINE_WRAPPER_NAME))
		).toBe(false);
	});
});
