/* oxlint-disable max-lines -- cohesive zero-install Spindle hook wrapper across Claude Code, agy, and Codex */
/**
 * Zero-install, fail-closed wrapper for Spindle hooks and status line across
 * Claude Code, Antigravity (`agy`), and Codex.
 *
 * Usage:
 *   bun "$(git rev-parse --show-toplevel)/scripts/spindle-hook.ts" \
 *     <claude|agy|codex> \
 *     <session-start|pre-tool-use|post-tool-use|user-prompt-submit|stop|statusline>
 *
 * Uses only Node/Bun builtins (via `./spindle/locate.ts` and
 * `./spindle/download.ts`) so a fresh checkout before `bun install` creates
 * `node_modules` can still auto-install Spindle or fail closed cleanly without
 * touching npmjs.org.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { ensureAgyStatusline } from "./spindle/agyStatusline.ts";
import { ensureCodexStatusline } from "./spindle/codexStatusline.ts";
import {
	describeSpindleFetchError,
	downloadSpindleBinary,
	downloadSpindlePlugins,
} from "./spindle/download.ts";
import { userClaudeSettingsPath } from "./spindle/legacyPlugins.ts";
import {
	hasVerifiedSpindlePlugins,
	isPlainObject,
	locateInstalledSpindle,
	type LocateOptions,
	readSpindlePin,
	SPINDLE_BINARY_CACHE_DIRECTORY,
	type SpindlePin,
} from "./spindle/locate.ts";
import {
	extractHookSessionIds,
	recordSpindleHookSession,
} from "./spindle/sessionMarker.ts";

export type HookAgent = "claude" | "agy" | "codex";
export type HookEvent =
	| "session-start"
	| "pre-tool-use"
	| "post-tool-use"
	| "user-prompt-submit"
	| "stop"
	| "statusline";

export type HookOutput = {
	exitCode: number;
	stdout?: string;
	stderr?: string;
};

export type FailClosedOptions = {
	isPreInvocation?: boolean;
};

export type ResolveResult =
	| { ok: true; binary: string }
	| { ok: false; reason: string };

export type AgySessionContext = {
	isPreInvocation: boolean;
	invocationNumber: number;
};

const REPO_ROOT = resolve(import.meta.dirname, "..");
const CLAUDE_BLOCK_EXIT = 2;
const CLAUDE_IN_TASK_EXIT = 3;
const HOOK_DOWNLOAD_TIMEOUT_MS = 40_000;

const SPINDLE_COMMAND_PATTERN =
	/\bspindle-hook\.ts\b|(?:^|[\s/\\"'`;&|(])spindle(?:\.exe)?(?=$|[\s"'`;&|)])/u;

export const SPINDLE_MISSING_PATH_NOTE =
	"Note: `spindle` is not on PATH; run Spindle commands via `bun run spindle <args>` (or `./.cache/spindle/current <args>`).";

export function parseAgent(value: string | undefined): HookAgent | undefined {
	switch (value) {
		case "claude":
		case "agy":
		case "codex":
			return value;
		default:
			return undefined;
	}
}

export function parseEvent(value: string | undefined): HookEvent | undefined {
	switch (value) {
		case "session-start":
		case "pre-tool-use":
		case "post-tool-use":
		case "user-prompt-submit":
		case "stop":
		case "statusline":
			return value;
		default:
			return undefined;
	}
}

export function formatSetupBlockedReason(detail: string): string {
	return `Spindle is not set up in this repo (${detail}). Run \`bun install\` or check network access; agent tools are locked until Spindle is available.`;
}

/** Normalizes Claude Code `SessionStart` exit code `3` (`inTask` sentinel) to `0`. */
export function normalizeDelegatedExitCode(
	agent: HookAgent,
	event: HookEvent,
	exitCode: number
): number {
	return agent === "claude" &&
		event === "session-start" &&
		exitCode === CLAUDE_IN_TASK_EXIT
		? 0
		: exitCode;
}

/** Whether a hook event should attempt cold-cache auto-install on miss. */
export function shouldAutoInstallForEvent(
	event: HookEvent,
	agyContext: AgySessionContext = {
		isPreInvocation: false,
		invocationNumber: 0,
	}
): boolean {
	if (event === "pre-tool-use") return true;
	if (event !== "session-start") return false;
	return !(agyContext.isPreInvocation && agyContext.invocationNumber > 0);
}

/** Parses `agy` `SessionStart`/`PreInvocation` stdin JSON to avoid duplicate PreInvocation noise. */
export function inspectAgySessionInput(stdinText: string): AgySessionContext {
	// oxlint-disable-next-line no-try -- builtins only; malformed hook stdin defaults to SessionStart
	try {
		const parsed: unknown = JSON.parse(stdinText);
		if (!isPlainObject(parsed)) {
			return { isPreInvocation: false, invocationNumber: 0 };
		}
		const isPreInvocation = parsed.hookEventName === "PreInvocation";
		const invocationNumber =
			typeof parsed.invocationNum === "number" ? parsed.invocationNum : 0;
		return { isPreInvocation, invocationNumber };
	} catch {
		return { isPreInvocation: false, invocationNumber: 0 };
	}
}

function failClosedSessionStart(
	agent: HookAgent,
	message: string,
	options: FailClosedOptions
): HookOutput {
	if (agent === "agy") {
		if (options.isPreInvocation === true) {
			return { exitCode: 0, stdout: "{}\n" };
		}
		return {
			exitCode: 0,
			stdout: `${JSON.stringify({
				injectSteps: [{ systemMessage: { systemMessage: message } }],
			})}\n`,
		};
	}
	return { exitCode: 0, stdout: `${message}\n` };
}

/** Fail-closed response emitted when Spindle cannot be found, installed, or launched. */
export function failClosedOutput(
	agent: HookAgent,
	event: HookEvent,
	detail: string,
	options: FailClosedOptions = {}
): HookOutput {
	if (event === "statusline") {
		return { exitCode: 0 };
	}

	const message = formatSetupBlockedReason(detail);

	if (event === "pre-tool-use") {
		if (agent === "claude") {
			return { exitCode: CLAUDE_BLOCK_EXIT, stderr: `${message}\n` };
		}
		if (agent === "agy") {
			return {
				exitCode: 0,
				stdout: `${JSON.stringify({ decision: "deny", reason: message })}\n`,
			};
		}
		return {
			exitCode: 0,
			stdout: `${JSON.stringify({ decision: "block", reason: message })}\n`,
		};
	}

	if (event === "session-start") {
		return failClosedSessionStart(agent, message, options);
	}

	return agent === "agy" ? { exitCode: 0, stdout: "{}\n" } : { exitCode: 0 };
}

/** True when a statusLine command already invokes Spindle (prevents recursion). */
export function isSpindleStatuslineCommand(command: string): boolean {
	return SPINDLE_COMMAND_PATTERN.test(command);
}

function extractStatuslineCommand(parsed: unknown): string | undefined {
	if (!isPlainObject(parsed) || !isPlainObject(parsed.statusLine))
		return undefined;
	const { command, type } = parsed.statusLine;
	if (type !== undefined && type !== "command") return undefined;
	if (typeof command !== "string") return undefined;
	const trimmed = command.trim();
	return trimmed !== "" && !isSpindleStatuslineCommand(trimmed)
		? trimmed
		: undefined;
}

/** Reads the user's personal Claude `statusLine.command` if set and non-Spindle. */
export function readUserClaudeStatuslineCommand(
	environment: Record<string, string | undefined> = process.env,
	home: string = homedir()
): string | undefined {
	const settingsPath = userClaudeSettingsPath(environment, home);
	// oxlint-disable-next-line no-try -- builtins only; missing or invalid user settings falls back cleanly
	try {
		return extractStatuslineCommand(
			JSON.parse(readFileSync(settingsPath, "utf8"))
		);
	} catch {
		return undefined;
	}
}

export function buildStatuslineArgs(userCommand: string | undefined): string[] {
	return userCommand === undefined
		? ["statusline"]
		: ["statusline", "--wrap-command", userCommand];
}

export type ResolveSpindleOptions = {
	repoRoot?: string;
	env?: Record<string, string | undefined>;
	platform?: string;
	arch?: string;
	pin?: SpindlePin;
	autoInstall?: boolean;
	timeoutMs?: number;
	fetch?: (url: string) => Promise<Response>;
};

async function autoInstallSpindle(
	repositoryRoot: string,
	options: ResolveSpindleOptions
): Promise<ResolveResult> {
	const fetchOverrides = {
		timeoutMs: options.timeoutMs ?? HOOK_DOWNLOAD_TIMEOUT_MS,
		...(options.fetch === undefined ? {} : { fetch: options.fetch }),
		...(options.platform === undefined
			? {}
			: { platform: options.platform }),
		...(options.arch === undefined ? {} : { arch: options.arch }),
		...(options.pin === undefined ? {} : { pin: options.pin }),
	};
	const binaryResult = await downloadSpindleBinary(
		repositoryRoot,
		fetchOverrides
	);
	if (!binaryResult.ok) {
		return {
			ok: false,
			reason: describeSpindleFetchError(binaryResult.error),
		};
	}
	const pluginsResult = await downloadSpindlePlugins(
		repositoryRoot,
		fetchOverrides
	);
	if (!pluginsResult.ok) {
		return {
			ok: false,
			reason: describeSpindleFetchError(pluginsResult.error),
		};
	}
	return { ok: true, binary: binaryResult.value };
}

function buildLocateOptions(
	environment: Record<string, string | undefined>,
	options: ResolveSpindleOptions
): LocateOptions {
	return {
		env: environment,
		...(options.platform === undefined
			? {}
			: { platform: options.platform }),
		...(options.arch === undefined ? {} : { arch: options.arch }),
		...(options.pin === undefined ? {} : { pin: options.pin }),
	};
}

function hasCachedPlugins(
	repositoryRoot: string,
	pin: SpindlePin | undefined
): boolean {
	const pinResult =
		pin === undefined
			? readSpindlePin(repositoryRoot)
			: { ok: true as const, pin };
	return (
		pinResult.ok &&
		hasVerifiedSpindlePlugins(repositoryRoot, pinResult.pin.plugins.sha256)
	);
}

function resolveLocally(
	located: ReturnType<typeof locateInstalledSpindle>,
	repositoryRoot: string,
	environment: Record<string, string | undefined>,
	options: ResolveSpindleOptions
): ResolveResult | undefined {
	if (environment.SPINDLE_BIN?.trim()) {
		return located.ok ? { ok: true, binary: located.binary } : located;
	}
	if (located.ok && hasCachedPlugins(repositoryRoot, options.pin)) {
		return { ok: true, binary: located.binary };
	}
	if (options.autoInstall === false) {
		return located.ok
			? { ok: false, reason: "spindle plugins are not installed" }
			: located;
	}
	return undefined;
}

/** Resolves `SPINDLE_BIN`, a verified cached binary (+ plugins), or auto-installs them. */
export async function resolveSpindle(
	options: ResolveSpindleOptions = {}
): Promise<ResolveResult> {
	const repositoryRoot = options.repoRoot ?? REPO_ROOT;
	const environment = options.env ?? process.env;
	const located = locateInstalledSpindle(
		repositoryRoot,
		buildLocateOptions(environment, options)
	);
	const local = resolveLocally(located, repositoryRoot, environment, options);
	return local ?? autoInstallSpindle(repositoryRoot, options);
}

function writeHookOutput(output: HookOutput): void {
	if (output.stdout !== undefined) {
		process.stdout.write(output.stdout);
	}
	if (output.stderr !== undefined) {
		process.stderr.write(output.stderr);
	}
}

function appendAgyMissingPathNote(
	stdout: string,
	agyContext: AgySessionContext
): string {
	if (agyContext.isPreInvocation) {
		return stdout;
	}
	let parsed: unknown;
	// oxlint-disable-next-line no-try -- builtins only; non-JSON stdout passes through untouched
	try {
		parsed = JSON.parse(stdout);
	} catch {
		return stdout;
	}
	if (!isPlainObject(parsed)) return stdout;

	const steps = parsed.injectSteps;
	if (!Array.isArray(steps)) {
		parsed.injectSteps = [
			{ systemMessage: { systemMessage: SPINDLE_MISSING_PATH_NOTE } },
		];
		return `${JSON.stringify(parsed)}\n`;
	}

	const stepList: unknown[] = steps;
	const targetStep = stepList.find(
		(step) =>
			isPlainObject(step) &&
			isPlainObject(step.systemMessage) &&
			typeof step.systemMessage.systemMessage === "string"
	);
	if (
		isPlainObject(targetStep) &&
		isPlainObject(targetStep.systemMessage) &&
		typeof targetStep.systemMessage.systemMessage === "string"
	) {
		const existing = targetStep.systemMessage.systemMessage;
		targetStep.systemMessage.systemMessage =
			existing === ""
				? SPINDLE_MISSING_PATH_NOTE
				: `${existing}\n${SPINDLE_MISSING_PATH_NOTE}`;
		return `${JSON.stringify(parsed)}\n`;
	}

	stepList.push({
		systemMessage: { systemMessage: SPINDLE_MISSING_PATH_NOTE },
	});
	return `${JSON.stringify(parsed)}\n`;
}

/** Appends a 1-line note on `session-start` when `spindle` is not on `PATH`. */
export function appendMissingPathNote(
	agent: HookAgent,
	stdout: string,
	agyContext: AgySessionContext = {
		isPreInvocation: false,
		invocationNumber: 0,
	}
): string {
	if (agent === "agy") {
		return appendAgyMissingPathNote(stdout, agyContext);
	}
	if (stdout === "") {
		return `${SPINDLE_MISSING_PATH_NOTE}\n`;
	}
	const separator = stdout.endsWith("\n") ? "" : "\n";
	return `${stdout}${separator}${SPINDLE_MISSING_PATH_NOTE}\n`;
}

type DelegatedOptions = {
	stdinBuffer?: Uint8Array | undefined;
	captureStdout?: boolean;
};

function runDelegated(
	binary: string,
	args: string[],
	options: DelegatedOptions = {}
):
	| { ok: true; exitCode: number; stdout?: string | undefined }
	| { ok: false; reason: string } {
	const stdoutStdio = options.captureStdout === true ? "pipe" : "inherit";
	const spawned =
		options.stdinBuffer === undefined
			? spawnSync(binary, args, {
					stdio: ["inherit", stdoutStdio, "inherit"],
				})
			: spawnSync(binary, args, {
					input: options.stdinBuffer,
					stdio: ["pipe", stdoutStdio, "inherit"],
				});
	if (spawned.error !== undefined) {
		return { ok: false, reason: spawned.error.message };
	}
	if (spawned.status === null) {
		return {
			ok: false,
			reason: `spindle terminated by signal ${spawned.signal ?? "unknown"}`,
		};
	}
	const stdout =
		options.captureStdout === true
			? new TextDecoder().decode(spawned.stdout)
			: undefined;
	return { ok: true, exitCode: spawned.status, stdout };
}

function shouldRecordSessionEvent(event: HookEvent): boolean {
	return (
		event === "session-start" ||
		event === "pre-tool-use" ||
		event === "post-tool-use"
	);
}

function parseHookStdinJson(stdinText: string): unknown {
	if (stdinText.trim() === "") return undefined;
	// oxlint-disable-next-line no-try -- builtins only; non-JSON stdin is ignored when extracting session IDs
	try {
		return JSON.parse(stdinText);
	} catch {
		return undefined;
	}
}

export function recordSessionFromHook(
	agent: HookAgent,
	event: HookEvent,
	stdinText: string,
	options: {
		repoRoot?: string;
		env?: Record<string, string | undefined>;
	} = {}
): void {
	if (!shouldRecordSessionEvent(event)) return;
	const repositoryRoot = options.repoRoot ?? REPO_ROOT;
	const environment = options.env ?? process.env;
	const parsed = parseHookStdinJson(stdinText);
	for (const sessionId of extractHookSessionIds(agent, parsed, environment)) {
		recordSpindleHookSession(repositoryRoot, agent, sessionId);
	}
}

async function readHookStdin(
	agent: HookAgent,
	event: HookEvent
): Promise<{
	stdinBuffer?: Uint8Array;
	stdinText: string;
	agyContext: AgySessionContext;
}> {
	if (!shouldRecordSessionEvent(event)) {
		return {
			stdinText: "",
			agyContext: { isPreInvocation: false, invocationNumber: 0 },
		};
	}
	const stdinBuffer = await Bun.stdin.bytes();
	const stdinText = new TextDecoder().decode(stdinBuffer);
	const agyContext =
		agent === "agy" && event === "session-start"
			? inspectAgySessionInput(stdinText)
			: { isPreInvocation: false, invocationNumber: 0 };
	return { stdinBuffer, stdinText, agyContext };
}

function shouldAttachMissingPathNote(
	agent: HookAgent,
	event: HookEvent,
	agyContext: AgySessionContext
): boolean {
	if (event !== "session-start" || Bun.which("spindle") !== null) {
		return false;
	}
	return !(agent === "agy" && agyContext.isPreInvocation);
}

function ensureHarnessStatusline(
	agent: HookAgent,
	event: HookEvent,
	agyContext: AgySessionContext
): void {
	if (event !== "session-start") return;
	if (agent === "agy" && !agyContext.isPreInvocation) {
		ensureAgyStatusline();
	} else if (agent === "codex") {
		ensureCodexStatusline();
	}
}

function readTrimmedFile(filePath: string): string {
	// oxlint-disable-next-line no-try -- builtins only; missing or unreadable marker triggers a refresh
	try {
		return readFileSync(filePath, "utf8").trim();
	} catch {
		return "";
	}
}

function writeTextBestEffort(filePath: string, content: string): void {
	// oxlint-disable-next-line no-try -- best-effort marker write must never fail a hook
	try {
		mkdirSync(dirname(filePath), { recursive: true });
		writeFileSync(filePath, content, "utf8");
	} catch {
		// ignore read-only or transient filesystem errors
	}
}

function isSkillsSyncCurrent(
	sentinel: string,
	markerPath: string,
	expectedTag: string
): boolean {
	if (!existsSync(sentinel)) return false;
	return expectedTag === "" || readTrimmedFile(markerPath) === expectedTag;
}

export function ensureSpindleSkillsInstalled(
	binary: string,
	event: HookEvent,
	agyContext: AgySessionContext,
	options: { repoRoot?: string; homeDirectory?: string } = {}
): void {
	if (event !== "session-start" || agyContext.isPreInvocation) return;
	const repositoryRoot = options.repoRoot ?? REPO_ROOT;
	const homeDirectory = options.homeDirectory ?? homedir();
	const sentinel = join(
		homeDirectory,
		".agents",
		"skills",
		"brainstorming",
		"SKILL.md"
	);
	const pinResult = readSpindlePin(repositoryRoot);
	const expectedTag = pinResult.ok ? pinResult.pin.tag.trim() : "";
	const markerPath = join(
		repositoryRoot,
		SPINDLE_BINARY_CACHE_DIRECTORY,
		"skills-sync.tag"
	);
	if (isSkillsSyncCurrent(sentinel, markerPath, expectedTag)) return;
	const result = spawnSync(binary, ["doctor", "--fix", "skills"], {
		stdio: "ignore",
		timeout: 5_000,
	});
	if (result.status === 0 && expectedTag !== "") {
		writeTextBestEffort(markerPath, `${expectedTag}\n`);
	}
}

async function runCli(
	agentArgument: string | undefined,
	eventArgument: string | undefined
): Promise<number> {
	const agent = parseAgent(agentArgument);
	const event = parseEvent(eventArgument);
	if (agent === undefined || event === undefined) {
		return 0;
	}

	const { stdinBuffer, stdinText, agyContext } = await readHookStdin(
		agent,
		event
	);
	ensureHarnessStatusline(agent, event, agyContext);
	const failOptions: FailClosedOptions = {
		isPreInvocation: agyContext.isPreInvocation,
	};

	const resolved = await resolveSpindle({
		autoInstall: shouldAutoInstallForEvent(event, agyContext),
	});
	if (!resolved.ok) {
		const output = failClosedOutput(
			agent,
			event,
			resolved.reason,
			failOptions
		);
		writeHookOutput(output);
		return output.exitCode;
	}

	ensureSpindleSkillsInstalled(resolved.binary, event, agyContext);

	const args =
		event === "statusline"
			? buildStatuslineArgs(readUserClaudeStatuslineCommand())
			: ["hook", "--format", agent, event];

	const shouldAppendPathNote = shouldAttachMissingPathNote(
		agent,
		event,
		agyContext
	);

	const delegated = runDelegated(resolved.binary, args, {
		stdinBuffer,
		captureStdout: shouldAppendPathNote,
	});
	if (!delegated.ok) {
		const output = failClosedOutput(
			agent,
			event,
			delegated.reason,
			failOptions
		);
		writeHookOutput(output);
		return output.exitCode;
	}
	const normalizedExitCode = normalizeDelegatedExitCode(
		agent,
		event,
		delegated.exitCode
	);
	if (normalizedExitCode === 0) {
		recordSessionFromHook(agent, event, stdinText);
	}
	if (shouldAppendPathNote) {
		const stdout = delegated.stdout ?? "";
		process.stdout.write(
			normalizedExitCode === 0
				? appendMissingPathNote(agent, stdout, agyContext)
				: stdout
		);
	}
	return normalizedExitCode;
}

if (import.meta.main) {
	const exitCode = await runCli(process.argv[2], process.argv[3]);
	if (exitCode !== 0) {
		process.exit(exitCode);
	}
}
