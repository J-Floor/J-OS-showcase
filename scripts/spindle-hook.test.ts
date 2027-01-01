import { afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
	chmodSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { git } from "./mirror/test-helpers.ts";
import { runSpindleCli } from "./spindle-cli.ts";
import {
	appendMissingPathNote,
	buildStatuslineArgs,
	ensureSpindleSkillsInstalled,
	failClosedOutput,
	formatSetupBlockedReason,
	inspectAgySessionInput,
	isSpindleStatuslineCommand,
	normalizeDelegatedExitCode,
	readUserClaudeStatuslineCommand,
	recordSessionFromHook,
	resolveSpindle,
	shouldAutoInstallForEvent,
	SPINDLE_MISSING_PATH_NOTE,
} from "./spindle-hook.ts";
import {
	cachedSpindleBinaryPath,
	cachedSpindlePluginsDirectory,
	sha256Hex,
	type SpindlePin,
} from "./spindle/fetch.ts";
import { SPINDLE_PLUGINS_MARKER } from "./spindle/locate.ts";
import {
	hasSpindleHookSession,
	sessionMarkerPath,
} from "./spindle/sessionMarker.ts";

const HOOK_SCRIPT = path.join(import.meta.dir, "spindle-hook.ts");
const CLI_SCRIPT = path.join(import.meta.dir, "spindle-cli.ts");
const REPO_ROOT = path.join(import.meta.dir, "..");
const temporaryRoots: string[] = [];

function makeTemporaryRoot(): string {
	const root = mkdtempSync(path.join(tmpdir(), "jos-spindle-hook-"));
	temporaryRoots.push(root);
	return root;
}

function makeFakeSpindle(root: string, scriptBody: string): string {
	const scriptPath = path.join(root, "fake-spindle");
	writeFileSync(scriptPath, `#!/bin/sh\n${scriptBody}\n`);
	chmodSync(scriptPath, 0o755);
	return scriptPath;
}

function makeTarGz(files: Record<string, string>): Uint8Array {
	const work = makeTemporaryRoot();
	const source = path.join(work, "src");
	mkdirSync(source, { recursive: true });
	for (const [relativePath, content] of Object.entries(files)) {
		const target = path.join(source, relativePath);
		mkdirSync(path.dirname(target), { recursive: true });
		writeFileSync(target, content);
	}
	const archive = path.join(work, "plugins.tar.gz");
	const packed = Bun.spawnSync(["tar", "-czf", archive, "-C", source, "."]);
	if (packed.exitCode !== 0) {
		throw new Error(`tar failed: ${packed.stderr.toString()}`);
	}
	return new Uint8Array(readFileSync(archive));
}

function runHookCli(
	agent: string,
	event: string,
	options: {
		stdin?: string;
		env?: Record<string, string | undefined>;
		cwd?: string;
	} = {}
) {
	const environment: Record<string, string> = {
		PATH: process.env.PATH ?? "",
		HOME: options.cwd ?? REPO_ROOT,
		USERPROFILE: options.cwd ?? REPO_ROOT,
	};
	const extraEntries = Object.entries(options.env ?? {});
	for (const [key, value] of extraEntries) {
		if (value !== undefined) environment[key] = value;
	}
	const result = Bun.spawnSync(
		[process.execPath, HOOK_SCRIPT, agent, event],
		{
			cwd: options.cwd ?? REPO_ROOT,
			env: environment,
			stdin: Buffer.from(options.stdin ?? ""),
			stdout: "pipe",
			stderr: "pipe",
		}
	);
	return {
		code: result.exitCode,
		stdout: result.stdout.toString(),
		stderr: result.stderr.toString(),
	};
}

afterEach(() => {
	while (temporaryRoots.length > 0) {
		const directory = temporaryRoots.pop();
		if (directory !== undefined) {
			rmSync(directory, { recursive: true, force: true });
		}
	}
});

describe("spindle hook config wiring", () => {
	test("claude settings wires statusLine and all lifecycle hooks through spindle-hook.ts", () => {
		const settings = JSON.parse(
			readFileSync(path.join(REPO_ROOT, ".claude/settings.json"), "utf8")
		) as {
			statusLine?: {
				type?: string;
				command?: string;
				refreshInterval?: number;
			};
			hooks?: Record<
				string,
				{ matcher?: string; hooks: { command: string }[] }[]
			>;
		};

		expect(settings.statusLine).toEqual({
			type: "command",
			command:
				'bun "$(git rev-parse --show-toplevel)/scripts/spindle-hook.ts" claude statusline',
			refreshInterval: 15,
		});

		const preToolUse = settings.hooks?.PreToolUse ?? [];
		const allToolsSpindle = preToolUse.find(
			(entry) =>
				entry.matcher === undefined &&
				entry.hooks.some((hook) =>
					hook.command.includes(
						'spindle-hook.ts" claude pre-tool-use'
					)
				)
		);
		expect(allToolsSpindle).toBeDefined();

		for (const [eventName, eventArgument] of [
			["SessionStart", "session-start"],
			["PostToolUse", "post-tool-use"],
			["UserPromptSubmit", "user-prompt-submit"],
			["Stop", "stop"],
		]) {
			const commands = (settings.hooks?.[eventName] ?? []).flatMap(
				(entry) => entry.hooks.map((hook) => hook.command)
			);
			expect(
				commands.some((command) =>
					command.includes(`spindle-hook.ts" claude ${eventArgument}`)
				)
			).toBe(true);
		}
	});

	test("claude settings disables official and custom superpowers plugins", () => {
		const settings = JSON.parse(
			readFileSync(path.join(REPO_ROOT, ".claude/settings.json"), "utf8")
		) as {
			enabledPlugins?: Record<string, boolean>;
		};

		expect(settings.enabledPlugins).toMatchObject({
			"superpowers@claude-plugins-official": false,
			"superpowers@superpowers-marketplace": false,
			"superpowers@official": false,
			"superpowers-custom@superpowers-custom": false,
		});
	});

	test("agy hooks.json wires session-start, all-tools pre-tool-use, post-tool-use, and stop", () => {
		const config = JSON.parse(
			readFileSync(path.join(REPO_ROOT, ".agents/hooks.json"), "utf8")
		) as {
			spindle: {
				SessionStart: { command: string }[];
				PreInvocation: { command: string }[];
				PreToolUse: {
					matcher?: string;
					hooks: { command: string }[];
				}[];
				PostToolUse: {
					matcher?: string;
					hooks: { command: string }[];
				}[];
				Stop: { command: string }[];
			};
		};

		expect(config.spindle.SessionStart[0]?.command).toContain(
			'spindle-hook.ts" agy session-start'
		);
		expect(config.spindle.PreInvocation[0]?.command).toContain(
			'spindle-hook.ts" agy session-start'
		);
		expect(
			config.spindle.PreToolUse.some(
				(entry) =>
					(entry.matcher === undefined || entry.matcher === "*") &&
					entry.hooks.some((hook) =>
						hook.command.includes(
							'spindle-hook.ts" agy pre-tool-use'
						)
					)
			)
		).toBe(true);
		expect(
			config.spindle.PostToolUse.some((entry) =>
				entry.hooks.some((hook) =>
					hook.command.includes('spindle-hook.ts" agy post-tool-use')
				)
			)
		).toBe(true);
		expect(config.spindle.Stop[0]?.command).toContain(
			'spindle-hook.ts" agy stop'
		);
	});

	test("codex hooks.json wires all lifecycle hooks with unmatched spindle PreToolUse", () => {
		const config = JSON.parse(
			readFileSync(path.join(REPO_ROOT, ".codex/hooks.json"), "utf8")
		) as {
			hooks: Record<
				string,
				{ matcher?: string; hooks: { command: string }[] }[]
			>;
		};

		const allToolsSpindle = config.hooks.PreToolUse.find(
			(entry) =>
				entry.matcher === undefined &&
				entry.hooks.some((hook) =>
					hook.command.includes('spindle-hook.ts" codex pre-tool-use')
				)
		);
		expect(allToolsSpindle).toBeDefined();

		for (const [eventName, eventArgument] of [
			["SessionStart", "session-start"],
			["PreToolUse", "pre-tool-use"],
			["PostToolUse", "post-tool-use"],
			["UserPromptSubmit", "user-prompt-submit"],
			["Stop", "stop"],
		]) {
			const commands = (config.hooks[eventName] ?? []).flatMap((entry) =>
				entry.hooks.map((hook) => hook.command)
			);
			expect(
				commands.some((command) =>
					command.includes(`spindle-hook.ts" codex ${eventArgument}`)
				)
			).toBe(true);
		}
	});
});

describe("failClosedOutput", () => {
	test("blocks pre-tool-use in every harness format", () => {
		const detail = "not installed";
		const expectedReason = formatSetupBlockedReason(detail);

		expect(failClosedOutput("claude", "pre-tool-use", detail)).toEqual({
			exitCode: 2,
			stderr: `${expectedReason}\n`,
		});

		expect(failClosedOutput("agy", "pre-tool-use", detail)).toEqual({
			exitCode: 0,
			stdout: `${JSON.stringify({ decision: "deny", reason: expectedReason })}\n`,
		});

		expect(failClosedOutput("codex", "pre-tool-use", detail)).toEqual({
			exitCode: 0,
			stdout: `${JSON.stringify({ decision: "block", reason: expectedReason })}\n`,
		});
	});

	test("injects setup-blocked warning on session-start", () => {
		const detail = "network down";
		const expectedReason = formatSetupBlockedReason(detail);

		expect(failClosedOutput("claude", "session-start", detail)).toEqual({
			exitCode: 0,
			stdout: `${expectedReason}\n`,
		});
		expect(failClosedOutput("codex", "session-start", detail)).toEqual({
			exitCode: 0,
			stdout: `${expectedReason}\n`,
		});
		expect(failClosedOutput("agy", "session-start", detail)).toEqual({
			exitCode: 0,
			stdout: `${JSON.stringify({
				injectSteps: [
					{ systemMessage: { systemMessage: expectedReason } },
				],
			})}\n`,
		});
		expect(
			failClosedOutput("agy", "session-start", detail, {
				isPreInvocation: true,
			})
		).toEqual({
			exitCode: 0,
			stdout: "{}\n",
		});
	});

	test("restricts autoInstall to session-start (first invocation) and pre-tool-use", () => {
		expect(shouldAutoInstallForEvent("session-start")).toBe(true);
		expect(shouldAutoInstallForEvent("pre-tool-use")).toBe(true);
		expect(
			shouldAutoInstallForEvent("session-start", {
				isPreInvocation: true,
				invocationNumber: 0,
			})
		).toBe(true);
		expect(
			shouldAutoInstallForEvent("session-start", {
				isPreInvocation: true,
				invocationNumber: 1,
			})
		).toBe(false);
		expect(shouldAutoInstallForEvent("post-tool-use")).toBe(false);
		expect(shouldAutoInstallForEvent("user-prompt-submit")).toBe(false);
		expect(shouldAutoInstallForEvent("stop")).toBe(false);
		expect(shouldAutoInstallForEvent("statusline")).toBe(false);

		expect(
			inspectAgySessionInput(
				JSON.stringify({
					hookEventName: "PreInvocation",
					invocationNum: 2,
				})
			)
		).toEqual({ isPreInvocation: true, invocationNumber: 2 });
		expect(inspectAgySessionInput("{bad json")).toEqual({
			isPreInvocation: false,
			invocationNumber: 0,
		});
	});

	test("normalizes Claude Code session-start exit code 3 to 0 only", () => {
		expect(normalizeDelegatedExitCode("claude", "session-start", 3)).toBe(
			0
		);
		expect(normalizeDelegatedExitCode("claude", "session-start", 2)).toBe(
			2
		);
		expect(normalizeDelegatedExitCode("claude", "pre-tool-use", 3)).toBe(3);
		expect(normalizeDelegatedExitCode("agy", "session-start", 3)).toBe(3);
	});

	test("stays non-blocking on post-tool-use, user-prompt-submit, stop, and statusline", () => {
		for (const event of [
			"post-tool-use",
			"user-prompt-submit",
			"stop",
		] as const) {
			expect(failClosedOutput("claude", event, "missing")).toEqual({
				exitCode: 0,
			});
			expect(failClosedOutput("codex", event, "missing")).toEqual({
				exitCode: 0,
			});
			expect(failClosedOutput("agy", event, "missing")).toEqual({
				exitCode: 0,
				stdout: "{}\n",
			});
		}

		expect(failClosedOutput("claude", "statusline", "missing")).toEqual({
			exitCode: 0,
		});
	});
});

describe("claude statusLine wrapping", () => {
	test("extracts personal statusLine command and guards against spindle recursion", () => {
		const home = makeTemporaryRoot();
		mkdirSync(path.join(home, ".claude"), { recursive: true });
		writeFileSync(
			path.join(home, ".claude", "settings.json"),
			JSON.stringify({
				statusLine: { type: "command", command: "starship prompt" },
			})
		);

		expect(readUserClaudeStatuslineCommand({}, home)).toBe(
			"starship prompt"
		);
		expect(buildStatuslineArgs("starship prompt")).toEqual([
			"statusline",
			"--wrap-command",
			"starship prompt",
		]);
		expect(buildStatuslineArgs(undefined)).toEqual(["statusline"]);

		const customDirectory = path.join(home, "custom-claude");
		mkdirSync(customDirectory, { recursive: true });
		writeFileSync(
			path.join(customDirectory, "settings.json"),
			JSON.stringify({
				statusLine: {
					type: "command",
					command: "bun scripts/spindle-hook.ts claude statusline",
				},
			})
		);
		expect(
			readUserClaudeStatuslineCommand(
				{ CLAUDE_CONFIG_DIR: customDirectory },
				home
			)
		).toBeUndefined();

		const promptTypeDirectory = path.join(home, "prompt-claude");
		mkdirSync(promptTypeDirectory, { recursive: true });
		writeFileSync(
			path.join(promptTypeDirectory, "settings.json"),
			JSON.stringify({
				statusLine: { type: "prompt", command: "starship prompt" },
			})
		);
		expect(
			readUserClaudeStatuslineCommand(
				{ CLAUDE_CONFIG_DIR: promptTypeDirectory },
				home
			)
		).toBeUndefined();

		expect(isSpindleStatuslineCommand("spindle statusline")).toBe(true);
		expect(
			isSpindleStatuslineCommand(
				"/usr/local/bin/spindle statusline --wrapped"
			)
		).toBe(true);
		expect(
			isSpindleStatuslineCommand("node ~/.claude/my-statusline.js")
		).toBe(false);
	});
});

describe("resolveSpindle auto-install", () => {
	test("auto-installs missing binary and plugins seamlessly when not cached", async () => {
		const root = makeTemporaryRoot();
		const binaryPayload = new TextEncoder().encode("#!/bin/sh\necho hi\n");
		const binaryDigest = sha256Hex(binaryPayload);
		const pluginsArchive = makeTarGz({
			"frontend/plugin.toml": 'name = "frontend"\n',
		});
		const pluginsDigest = sha256Hex(pluginsArchive);

		const pin: SpindlePin = {
			repo: "stanlrt/spindle",
			tag: "v0.1.0",
			platforms: {
				"linux-x64": {
					asset: "spindle-linux-amd64",
					sha256: binaryDigest,
				},
			},
			plugins: {
				asset: "spindle-plugins.tar.gz",
				sha256: pluginsDigest,
			},
		};

		const fetchedUrls: string[] = [];
		function stubFetch(url: string): Promise<Response> {
			fetchedUrls.push(url);
			if (url.endsWith("spindle-plugins.tar.gz")) {
				return Promise.resolve(
					new Response(pluginsArchive, { status: 200 })
				);
			}
			return Promise.resolve(
				new Response(binaryPayload, { status: 200 })
			);
		}

		const resolved = await resolveSpindle({
			repoRoot: root,
			env: {},
			platform: "linux",
			arch: "x64",
			pin,
			fetch: stubFetch,
		});
		expect(resolved).toEqual({
			ok: true,
			binary: cachedSpindleBinaryPath(root, binaryDigest, "linux"),
		});
		expect(fetchedUrls).toHaveLength(2);

		// Second call hits the verified cache with zero downloads.
		const cached = await resolveSpindle({
			repoRoot: root,
			env: {},
			platform: "linux",
			arch: "x64",
			pin,
			fetch: () => {
				throw new Error("should not re-download");
			},
		});
		expect(cached).toEqual(resolved);
		expect(
			readFileSync(
				path.join(
					cachedSpindlePluginsDirectory(root),
					SPINDLE_PLUGINS_MARKER
				),
				"utf8"
			).trim()
		).toBe(pluginsDigest);
	});

	test("reuses the main checkout cache from a linked git worktree without re-downloading", async () => {
		const root = makeTemporaryRoot();
		const mainRepository = path.join(root, "main");
		mkdirSync(mainRepository, { recursive: true });
		git(mainRepository, "init", "-q");
		git(mainRepository, "commit", "-q", "--allow-empty", "-m", "init");

		const binaryPayload = new TextEncoder().encode("#!/bin/sh\necho ok\n");
		const binaryDigest = sha256Hex(binaryPayload);
		const pluginsDigest = "d".repeat(64);
		const pin: SpindlePin = {
			repo: "stanlrt/spindle",
			tag: "v0.1.0",
			platforms: {
				"linux-x64": {
					asset: "spindle-linux-amd64",
					sha256: binaryDigest,
				},
			},
			plugins: {
				asset: "spindle-plugins.tar.gz",
				sha256: pluginsDigest,
			},
		};

		const binaryPath = cachedSpindleBinaryPath(
			mainRepository,
			binaryDigest,
			"linux"
		);
		mkdirSync(path.dirname(binaryPath), { recursive: true });
		writeFileSync(binaryPath, binaryPayload);
		chmodSync(binaryPath, 0o755);

		const pluginsDirectory = cachedSpindlePluginsDirectory(mainRepository);
		mkdirSync(pluginsDirectory, { recursive: true });
		writeFileSync(
			path.join(pluginsDirectory, SPINDLE_PLUGINS_MARKER),
			`${pluginsDigest}\n`
		);

		const worktree = path.join(root, "linked-wt");
		git(mainRepository, "worktree", "add", "-q", "--detach", worktree);

		const resolved = await resolveSpindle({
			repoRoot: realpathSync(worktree),
			env: {},
			platform: "linux",
			arch: "x64",
			pin,
			autoInstall: false,
		});
		expect(resolved).toEqual({
			ok: true,
			binary: cachedSpindleBinaryPath(
				realpathSync(mainRepository),
				binaryDigest,
				"linux"
			),
		});
	});
});

describe("spindle-hook CLI delegation and fail-closed behavior", () => {
	test("delegates hook events to SPINDLE_BIN forwarding stdin, stdout, stderr, and exit code", () => {
		const root = makeTemporaryRoot();
		const fakeSpindle = makeFakeSpindle(
			root,
			'body=$(cat); printf "ARGS=%s|IN=%s\\n" "$*" "$body"; printf "ERR=note\\n" >&2; exit 2'
		);

		const result = runHookCli("claude", "pre-tool-use", {
			stdin: '{"tool_name":"Edit"}',
			env: { SPINDLE_BIN: fakeSpindle },
			cwd: root,
		});
		expect(result.code).toBe(2);
		expect(result.stdout).toBe(
			'ARGS=hook --format claude pre-tool-use|IN={"tool_name":"Edit"}\n'
		);
		expect(result.stderr).toBe("ERR=note\n");
	});

	test("normalizes Claude session-start exit code 3 to 0 while preserving stdout", () => {
		const root = makeTemporaryRoot();
		const fakeSpindle = makeFakeSpindle(
			root,
			'printf "TASK BRIEF\\n"; exit 3'
		);
		const binDirectory = path.join(root, "bin");
		mkdirSync(binDirectory, { recursive: true });
		const pathSpindle = path.join(binDirectory, "spindle");
		writeFileSync(pathSpindle, "#!/bin/sh\nexit 0\n");
		chmodSync(pathSpindle, 0o755);

		const result = runHookCli("claude", "session-start", {
			env: {
				SPINDLE_BIN: fakeSpindle,
				PATH: `${binDirectory}:${process.env.PATH ?? ""}`,
			},
			cwd: root,
		});
		expect(result).toEqual({
			code: 0,
			stdout: "TASK BRIEF\n",
			stderr: "",
		});
	});

	test("appends missing-PATH note on session-start when spindle is absent from PATH", () => {
		const root = makeTemporaryRoot();
		const claudeFake = makeFakeSpindle(
			makeTemporaryRoot(),
			'printf "TASK BRIEF\\n"'
		);
		const agyFake = makeFakeSpindle(
			makeTemporaryRoot(),
			'printf \'{"injectSteps":[{"systemMessage":{"systemMessage":"HELLO"}}]}\\n\''
		);
		const pathWithoutSpindle = path.join(root, "empty-path");
		mkdirSync(pathWithoutSpindle, { recursive: true });

		const claudeResult = runHookCli("claude", "session-start", {
			env: { SPINDLE_BIN: claudeFake, PATH: pathWithoutSpindle },
			cwd: root,
		});
		expect(claudeResult).toEqual({
			code: 0,
			stdout: `TASK BRIEF\n${SPINDLE_MISSING_PATH_NOTE}\n`,
			stderr: "",
		});

		const codexResult = runHookCli("codex", "session-start", {
			env: { SPINDLE_BIN: claudeFake, PATH: pathWithoutSpindle },
			cwd: root,
		});
		expect(codexResult).toEqual({
			code: 0,
			stdout: `TASK BRIEF\n${SPINDLE_MISSING_PATH_NOTE}\n`,
			stderr: "",
		});

		const agyResult = runHookCli("agy", "session-start", {
			stdin: JSON.stringify({ hookEventName: "SessionStart" }),
			env: { SPINDLE_BIN: agyFake, PATH: pathWithoutSpindle },
			cwd: root,
		});
		expect(agyResult.code).toBe(0);
		expect(JSON.parse(agyResult.stdout)).toEqual({
			injectSteps: [
				{
					systemMessage: {
						systemMessage: `HELLO\n${SPINDLE_MISSING_PATH_NOTE}`,
					},
				},
			],
		});

		expect(JSON.parse(appendMissingPathNote("agy", "{}"))).toEqual({
			injectSteps: [
				{
					systemMessage: {
						systemMessage: SPINDLE_MISSING_PATH_NOTE,
					},
				},
			],
		});
		expect(
			appendMissingPathNote("agy", "{}", {
				isPreInvocation: true,
				invocationNumber: 0,
			})
		).toBe("{}");

		const agyEmptyFake = makeFakeSpindle(
			makeTemporaryRoot(),
			'printf "{}\\n"'
		);
		const preInvocationZero = runHookCli("agy", "session-start", {
			stdin: JSON.stringify({
				hookEventName: "PreInvocation",
				invocationNum: 0,
			}),
			env: { SPINDLE_BIN: agyEmptyFake, PATH: pathWithoutSpindle },
			cwd: root,
		});
		expect(preInvocationZero).toEqual({
			code: 0,
			stdout: "{}\n",
			stderr: "",
		});

		const failingFake = makeFakeSpindle(
			makeTemporaryRoot(),
			'printf "ERR_OUT\\n"; exit 1'
		);
		const failedStart = runHookCli("claude", "session-start", {
			env: { SPINDLE_BIN: failingFake, PATH: pathWithoutSpindle },
			cwd: root,
		});
		expect(failedStart).toEqual({
			code: 1,
			stdout: "ERR_OUT\n",
			stderr: "",
		});
	});

	test("spindle-cli forwards args and exit code using the resolved binary", async () => {
		const root = makeTemporaryRoot();
		const fakeSpindle = makeFakeSpindle(
			root,
			'printf "CLI_ARGS=%s\\n" "$*"; exit 7'
		);

		const directCode = await runSpindleCli(["status", "--json"], {
			repoRoot: root,
			env: { SPINDLE_BIN: fakeSpindle },
		});
		expect(directCode).toBe(7);

		const spawned = Bun.spawnSync(
			[process.execPath, CLI_SCRIPT, "task", "add", "feat: demo"],
			{
				cwd: root,
				env: {
					PATH: process.env.PATH ?? "",
					SPINDLE_BIN: fakeSpindle,
				},
				stdout: "pipe",
				stderr: "pipe",
			}
		);
		expect(spawned.exitCode).toBe(7);
		expect(spawned.stdout.toString()).toBe(
			"CLI_ARGS=task add feat: demo\n"
		);

		const missingCode = await runSpindleCli(["status"], {
			repoRoot: root,
			env: { SPINDLE_BIN: path.join(root, "no-spindle") },
			autoInstall: false,
		});
		expect(missingCode).toBe(1);
	});

	test("forwards stdin on agy session-start and suppresses PreInvocation fail-closed spam", () => {
		const root = makeTemporaryRoot();
		const fakeSpindle = makeFakeSpindle(
			root,
			'body=$(cat); printf "IN=%s\\n" "$body"'
		);
		const preInvocationPayload = JSON.stringify({
			hookEventName: "PreInvocation",
			invocationNum: 1,
		});

		const delegated = runHookCli("agy", "session-start", {
			stdin: preInvocationPayload,
			env: { SPINDLE_BIN: fakeSpindle },
			cwd: root,
		});
		expect(delegated).toEqual({
			code: 0,
			stdout: `IN=${preInvocationPayload}\n`,
			stderr: "",
		});

		const missing = path.join(root, "missing-spindle");
		const failClosedPreInvocation = runHookCli("agy", "session-start", {
			stdin: preInvocationPayload,
			env: { SPINDLE_BIN: missing },
			cwd: root,
		});
		expect(failClosedPreInvocation).toEqual({
			code: 0,
			stdout: "{}\n",
			stderr: "",
		});
	});

	test("delegates claude statusline with --wrap-command when user has a personal statusLine", () => {
		const root = makeTemporaryRoot();
		const fakeSpindle = makeFakeSpindle(root, 'printf "ARGS=%s\\n" "$*"');
		const configDirectory = path.join(root, "claude-config");
		mkdirSync(configDirectory, { recursive: true });
		writeFileSync(
			path.join(configDirectory, "settings.json"),
			JSON.stringify({
				statusLine: { type: "command", command: "my-personal-bar" },
			})
		);

		const wrapped = runHookCli("claude", "statusline", {
			env: {
				SPINDLE_BIN: fakeSpindle,
				CLAUDE_CONFIG_DIR: configDirectory,
			},
			cwd: root,
		});
		expect(wrapped.code).toBe(0);
		expect(wrapped.stdout).toBe(
			"ARGS=statusline --wrap-command my-personal-bar\n"
		);

		const plain = runHookCli("claude", "statusline", {
			env: {
				SPINDLE_BIN: fakeSpindle,
				CLAUDE_CONFIG_DIR: path.join(root, "no-such-dir"),
			},
			cwd: root,
		});
		expect(plain.code).toBe(0);
		expect(plain.stdout).toBe("ARGS=statusline\n");
	});

	test("fails closed on pre-tool-use and session-start when SPINDLE_BIN is missing, and fails open on statusline", () => {
		const root = makeTemporaryRoot();
		const missing = path.join(root, "missing-spindle");

		const claudePre = runHookCli("claude", "pre-tool-use", {
			env: { SPINDLE_BIN: missing },
			cwd: root,
		});
		expect(claudePre.code).toBe(2);
		expect(claudePre.stderr).toContain(
			"Spindle is not set up in this repo"
		);

		const agyPre = runHookCli("agy", "pre-tool-use", {
			env: { SPINDLE_BIN: missing },
			cwd: root,
		});
		expect(agyPre.code).toBe(0);
		expect(JSON.parse(agyPre.stdout)).toMatchObject({ decision: "deny" });

		const codexPre = runHookCli("codex", "pre-tool-use", {
			env: { SPINDLE_BIN: missing },
			cwd: root,
		});
		expect(codexPre.code).toBe(0);
		expect(JSON.parse(codexPre.stdout)).toMatchObject({
			decision: "block",
		});

		const agyStart = runHookCli("agy", "session-start", {
			env: { SPINDLE_BIN: missing },
			cwd: root,
		});
		expect(agyStart.code).toBe(0);
		expect(agyStart.stdout).toContain("injectSteps");

		const statusline = runHookCli("claude", "statusline", {
			env: { SPINDLE_BIN: missing },
			cwd: root,
		});
		expect(statusline).toEqual({ code: 0, stdout: "", stderr: "" });
	});

	test("records session markers on session-start, pre-tool-use, and post-tool-use while forwarding stdin", () => {
		const root = makeTemporaryRoot();
		recordSessionFromHook(
			"agy",
			"session-start",
			JSON.stringify({
				conversationId: "agy-conv-1",
				rootConversationId: "agy-root-1",
			}),
			{
				repoRoot: root,
				env: { ANTIGRAVITY_CONVERSATION_ID: "agy-env-1" },
			}
		);
		expect(hasSpindleHookSession(root, "agy", "agy-conv-1")).toBe(true);
		expect(hasSpindleHookSession(root, "agy", "agy-root-1")).toBe(true);
		expect(hasSpindleHookSession(root, "agy", "agy-env-1")).toBe(true);

		recordSessionFromHook(
			"codex",
			"post-tool-use",
			JSON.stringify({ session_id: "codex-stdin-1" }),
			{
				repoRoot: root,
				env: { CODEX_THREAD_ID: "codex-env-1" },
			}
		);
		expect(hasSpindleHookSession(root, "codex", "codex-stdin-1")).toBe(
			true
		);
		expect(hasSpindleHookSession(root, "codex", "codex-env-1")).toBe(true);

		// Non-lifecycle events like statusline/stop do not write session markers.
		recordSessionFromHook(
			"claude",
			"stop",
			JSON.stringify({ session_id: "claude-stop-ignored" }),
			{ repoRoot: root, env: {} }
		);
		expect(
			hasSpindleHookSession(root, "claude", "claude-stop-ignored")
		).toBe(false);

		// End-to-end CLI: Claude session-start exit 3 (normalized to 0) records the marker
		// AND forwards stdin verbatim; a failing hook does NOT record a marker.
		const suffix = randomUUID();
		const okSession = `test-claude-ok-${suffix}`;
		const failSession = `test-claude-fail-${suffix}`;
		const okMarker = sessionMarkerPath(REPO_ROOT, "claude", okSession);
		const failMarker = sessionMarkerPath(REPO_ROOT, "claude", failSession);
		temporaryRoots.push(okMarker, failMarker);

		const okFake = makeFakeSpindle(
			root,
			'body=$(cat); printf "IN=%s\\n" "$body"; exit 3'
		);
		const okPayload = JSON.stringify({ session_id: okSession });
		const okResult = runHookCli("claude", "session-start", {
			stdin: okPayload,
			env: { SPINDLE_BIN: okFake },
			cwd: root,
		});
		expect(okResult.code).toBe(0);
		expect(okResult.stdout).toContain(`IN=${okPayload}`);
		expect(hasSpindleHookSession(REPO_ROOT, "claude", okSession)).toBe(
			true
		);

		const failFake = makeFakeSpindle(root, "exit 2");
		const failResult = runHookCli("claude", "pre-tool-use", {
			stdin: JSON.stringify({ session_id: failSession }),
			env: { SPINDLE_BIN: failFake },
			cwd: root,
		});
		expect(failResult.code).toBe(2);
		expect(hasSpindleHookSession(REPO_ROOT, "claude", failSession)).toBe(
			false
		);
	});

	test("ensureSpindleSkillsInstalled refreshes once per pin.json tag bump and fast-skips thereafter", () => {
		const root = makeTemporaryRoot();
		const homeDirectory = makeTemporaryRoot();
		const failRoot = makeTemporaryRoot();
		const pinPath = path.join(root, "scripts", "spindle", "pin.json");
		const sentinel = path.join(
			homeDirectory,
			".agents",
			"skills",
			"brainstorming",
			"SKILL.md"
		);
		const callLog = path.join(root, "calls.log");
		mkdirSync(path.dirname(pinPath), { recursive: true });
		mkdirSync(path.dirname(sentinel), { recursive: true });
		writeFileSync(sentinel, "# brainstorming\n", "utf8");

		function writePin(tag: string): void {
			writeFileSync(
				pinPath,
				JSON.stringify({
					repo: "stanlrt/spindle",
					tag,
					platforms: {},
					plugins: {
						asset: "spindle-plugins.tar.gz",
						sha256: "a".repeat(64),
					},
				}),
				"utf8"
			);
		}
		writePin("v0.1.7");

		const fakeBinary = makeFakeSpindle(
			root,
			`printf "%s\\n" "$*" >> "${callLog}"`
		);
		const notPre = { isPreInvocation: false, invocationNumber: 0 };

		// Pre-invocation and non-session-start events never run doctor --fix skills.
		ensureSpindleSkillsInstalled(fakeBinary, "pre-tool-use", notPre, {
			repoRoot: root,
			homeDirectory,
		});
		ensureSpindleSkillsInstalled(
			fakeBinary,
			"session-start",
			{ isPreInvocation: true, invocationNumber: 0 },
			{ repoRoot: root, homeDirectory }
		);
		expect(() => readFileSync(callLog, "utf8")).toThrow();

		// First session-start for v0.1.7 runs doctor --fix skills even though sentinel exists.
		ensureSpindleSkillsInstalled(fakeBinary, "session-start", notPre, {
			repoRoot: root,
			homeDirectory,
		});
		expect(readFileSync(callLog, "utf8").trim().split("\n")).toEqual([
			"doctor --fix skills",
		]);

		// Second session-start on the same tag fast-skips.
		ensureSpindleSkillsInstalled(fakeBinary, "session-start", notPre, {
			repoRoot: root,
			homeDirectory,
		});
		expect(readFileSync(callLog, "utf8").trim().split("\n")).toEqual([
			"doctor --fix skills",
		]);

		// Bumping pin.json triggers one refresh; failing doctor does not advance the marker.
		writePin("v0.1.8");
		const failingBinary = makeFakeSpindle(failRoot, "exit 1");
		ensureSpindleSkillsInstalled(failingBinary, "session-start", notPre, {
			repoRoot: root,
			homeDirectory,
		});
		ensureSpindleSkillsInstalled(fakeBinary, "session-start", notPre, {
			repoRoot: root,
			homeDirectory,
		});
		expect(readFileSync(callLog, "utf8").trim().split("\n")).toEqual([
			"doctor --fix skills",
			"doctor --fix skills",
		]);
	});
});
