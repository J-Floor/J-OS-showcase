/**
 * Lock-free, builtins-only per-session marker tracking whether Spindle hooks
 * have executed in the current agent session, plus copy-to-clipboard restart
 * guidance when an unhooked transition session is detected.
 *
 * Used by `scripts/spindle-hook.ts` to record active sessions and by
 * `scripts/agent-guard.ts`, `scripts/install-tools.ts`,
 * `scripts/check-affected.ts`, and `scripts/leaks.ts` to stop transition
 * sessions that started before Spindle hooks were loaded.
 */
import { spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	readdirSync,
	rmSync,
	statSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";

import {
	cacheRootsFor,
	hasSpindleConfig,
	isPlainObject,
	resolveMainWorktreeRoot,
	sha256Hex,
	SPINDLE_BINARY_CACHE_DIRECTORY,
	SPINDLE_SESSIONS_DIRECTORY_NAME,
} from "./locate.ts";
import { quoteShellPath } from "./statuslineShared.ts";

export type SessionAgent = "claude" | "agy" | "codex";

export type UnregisteredAgentSession = {
	agent: SessionAgent;
	sessionId: string;
};

export type ClipboardRunner = (
	command: string,
	args: readonly string[],
	input: string
) => boolean;

export type CopyToClipboardOptions = {
	platform?: string;
	env?: Record<string, string | undefined>;
	run?: ClipboardRunner;
};

export type FormatSessionRestartOptions = {
	copiedToClipboard?: boolean;
	platform?: string;
};

export type NotifySessionRestartOptions = {
	env?: Record<string, string | undefined>;
	platform?: string;
	copyToClipboard?: (text: string) => boolean;
};

export const SPINDLE_SESSIONS_CACHE_DIRECTORY = join(
	SPINDLE_BINARY_CACHE_DIRECTORY,
	SPINDLE_SESSIONS_DIRECTORY_NAME
);

const MAX_SESSION_MARKERS = 200;
const PRUNED_SESSION_MARKERS = 150;
const MARKER_REFRESH_INTERVAL_MS = 3_600_000;
const CLIPBOARD_TIMEOUT_MS = 500;

function trimmedText(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const candidate = value.trim();
	return candidate.length > 0 ? candidate : undefined;
}

function markerFileName(agent: SessionAgent, sessionId: string): string {
	return sha256Hex(new TextEncoder().encode(`${agent}:${sessionId}`));
}

export function sessionMarkerPath(
	cacheRoot: string,
	agent: SessionAgent,
	sessionId: string
): string {
	return join(
		cacheRoot,
		SPINDLE_SESSIONS_CACHE_DIRECTORY,
		markerFileName(agent, sessionId)
	);
}

function markerMtimeMs(filePath: string): number {
	// oxlint-disable-next-line no-try -- builtins only; concurrent removal during pruning is benign
	try {
		return statSync(filePath).mtimeMs;
	} catch {
		return 0;
	}
}

function refreshMarkerIfStale(filePath: string, nowMs: number): void {
	if (nowMs - markerMtimeMs(filePath) < MARKER_REFRESH_INTERVAL_MS) return;
	// oxlint-disable-next-line no-try -- builtins only; mtime refresh is best-effort
	try {
		const timestamp = new Date(nowMs);
		utimesSync(filePath, timestamp, timestamp);
	} catch {
		// Best-effort refresh only.
	}
}

function pruneSessionDirectory(sessionsDirectory: string): void {
	// oxlint-disable-next-line no-try -- builtins only; best-effort cleanup never blocks hooks
	try {
		const entries = readdirSync(sessionsDirectory);
		if (entries.length < MAX_SESSION_MARKERS) return;
		const dated = entries
			.map((name) => {
				const fullPath = join(sessionsDirectory, name);
				return { fullPath, mtimeMs: markerMtimeMs(fullPath) };
			})
			.toSorted((left, right) => left.mtimeMs - right.mtimeMs);
		const excessCount = dated.length - PRUNED_SESSION_MARKERS;
		for (const entry of dated.slice(0, excessCount)) {
			rmSync(entry.fullPath, { force: true });
		}
	} catch {
		// Best-effort cleanup only.
	}
}

/** Records that Spindle hooks ran in `sessionId` for `agent`. Best-effort; never throws. */
export function recordSpindleHookSession(
	repositoryRoot: string,
	agent: SessionAgent,
	sessionId: string
): void {
	const trimmed = trimmedText(sessionId);
	if (trimmed === undefined) return;
	const nowMs = Date.now();
	for (const cacheRoot of cacheRootsFor(repositoryRoot)) {
		const markerPath = sessionMarkerPath(cacheRoot, agent, trimmed);
		if (existsSync(markerPath)) {
			refreshMarkerIfStale(markerPath, nowMs);
			continue;
		}
		// oxlint-disable-next-line no-try -- builtins only; marker recording is best-effort and must never throw
		try {
			const sessionsDirectory = join(
				cacheRoot,
				SPINDLE_SESSIONS_CACHE_DIRECTORY
			);
			mkdirSync(sessionsDirectory, { recursive: true });
			pruneSessionDirectory(sessionsDirectory);
			writeFileSync(markerPath, "");
		} catch {
			// Best-effort marker write only.
		}
	}
}

/** True when any cache root (active checkout or main worktree) has a marker for `(agent, sessionId)`. */
export function hasSpindleHookSession(
	repositoryRoot: string,
	agent: SessionAgent,
	sessionId: string
): boolean {
	const trimmed = trimmedText(sessionId);
	if (trimmed === undefined) return false;
	return cacheRootsFor(repositoryRoot).some((cacheRoot) =>
		existsSync(sessionMarkerPath(cacheRoot, agent, trimmed))
	);
}

/** Extracts deduplicated, non-empty session IDs from a hook stdin payload and environment. */
export function extractHookSessionIds(
	agent: SessionAgent,
	input: unknown,
	environment: Record<string, string | undefined> = {}
): string[] {
	const ids = new Set<string>();
	function addId(value: unknown): void {
		const trimmed = trimmedText(value);
		if (trimmed !== undefined) ids.add(trimmed);
	}
	if (isPlainObject(input)) {
		if (agent === "agy") {
			addId(input.conversationId);
			addId(input.rootConversationId);
		} else {
			addId(input.session_id);
		}
	}
	if (agent === "agy") {
		addId(environment.ANTIGRAVITY_CONVERSATION_ID);
		addId(environment.ANTIGRAVITY_ROOT_CONVERSATION_ID);
	} else if (agent === "codex") {
		addId(environment.CODEX_THREAD_ID);
	} else {
		addId(environment.CLAUDE_SESSION_ID);
	}
	return [...ids];
}

function detectUnregisteredAgySession(
	repositoryRoot: string,
	environment: Record<string, string | undefined>
): UnregisteredAgentSession | undefined {
	const agySessionId = trimmedText(environment.ANTIGRAVITY_CONVERSATION_ID);
	if (agySessionId === undefined) return undefined;
	const agyRootId = trimmedText(environment.ANTIGRAVITY_ROOT_CONVERSATION_ID);
	const isRegistered =
		hasSpindleHookSession(repositoryRoot, "agy", agySessionId) ||
		(agyRootId !== undefined &&
			hasSpindleHookSession(repositoryRoot, "agy", agyRootId));
	return isRegistered ? undefined : { agent: "agy", sessionId: agySessionId };
}

function detectUnregisteredEnvironmentSession(
	repositoryRoot: string,
	agent: "codex" | "claude",
	rawSessionId: string | undefined
): UnregisteredAgentSession | undefined {
	const sessionId = trimmedText(rawSessionId);
	if (
		sessionId === undefined ||
		hasSpindleHookSession(repositoryRoot, agent, sessionId)
	) {
		return undefined;
	}
	return { agent, sessionId };
}

/**
 * Detects an active agent session (via harness env vars) whose Spindle hooks
 * have not run in `repositoryRoot`. Returns `undefined` for human terminals,
 * CI environments, repos without Spindle config, and registered sessions.
 */
export function detectUnregisteredAgentSession(
	repositoryRoot: string,
	environment: Record<string, string | undefined> = process.env
): UnregisteredAgentSession | undefined {
	if (
		!hasSpindleConfig(repositoryRoot) ||
		environment.GITHUB_ACTIONS === "true" ||
		environment.CI === "true"
	) {
		return undefined;
	}

	return (
		detectUnregisteredAgySession(repositoryRoot, environment) ??
		detectUnregisteredEnvironmentSession(
			repositoryRoot,
			"codex",
			environment.CODEX_THREAD_ID
		) ??
		detectUnregisteredEnvironmentSession(
			repositoryRoot,
			"claude",
			environment.CLAUDE_SESSION_ID
		)
	);
}

/** Builds a copy-pasteable shell command to restart the agent in the main checkout. */
export function buildSessionRestartCommand(
	repositoryRoot: string,
	agent: SessionAgent,
	platform: string = process.platform
): string {
	const mainRoot = resolveMainWorktreeRoot(repositoryRoot) ?? repositoryRoot;
	return `cd ${quoteShellPath(mainRoot, platform)} && git pull --ff-only origin main && ${agent}`;
}

function defaultClipboardRunner(
	command: string,
	args: readonly string[],
	input: string
): boolean {
	// oxlint-disable-next-line no-try -- builtins only; clipboard write is best-effort and never throws
	try {
		const result = spawnSync(command, [...args], {
			input,
			encoding: "utf8",
			timeout: CLIPBOARD_TIMEOUT_MS,
			stdio: ["pipe", "ignore", "ignore"],
		});
		return result.error === undefined && result.status === 0;
	} catch {
		return false;
	}
}

function clipboardCandidates(
	platform: string,
	environment: Record<string, string | undefined>
): [string, string[]][] {
	if (platform === "darwin") return [["pbcopy", []]];
	if (platform === "win32") return [["clip", []]];
	const candidates: [string, string[]][] = [];
	if (trimmedText(environment.WAYLAND_DISPLAY) !== undefined) {
		candidates.push(["wl-copy", []]);
	}
	candidates.push(
		["xclip", ["-selection", "clipboard"]],
		["xsel", ["--clipboard", "--input"]],
		["clip.exe", []]
	);
	return candidates;
}

/** Best-effort system clipboard write (500ms timeout, never throws). */
export function copyToClipboardBestEffort(
	text: string,
	options: CopyToClipboardOptions = {}
): boolean {
	const environment = options.env ?? process.env;
	if (
		environment.JOS_DISABLE_CLIPBOARD === "1" ||
		environment.CI === "true" ||
		environment.GITHUB_ACTIONS === "true"
	) {
		return false;
	}
	const platform = options.platform ?? process.platform;
	const { run = defaultClipboardRunner } = options;
	for (const [command, args] of clipboardCandidates(platform, environment)) {
		if (run(command, args, text)) {
			return true;
		}
	}
	return false;
}

export function formatSessionRestartMessage(
	agent: SessionAgent,
	repositoryRoot?: string,
	options: FormatSessionRestartOptions = {}
): string {
	const base = `Spindle replaced Superpowers on main, but this ${agent} session started before Spindle hooks were loaded. Stop immediately and ask the user to start a new session in this repo so Spindle activates.`;
	if (repositoryRoot === undefined) return base;
	const command = buildSessionRestartCommand(
		repositoryRoot,
		agent,
		options.platform
	);
	const copiedNote =
		options.copiedToClipboard === true ? " (copied to clipboard)" : "";
	return `${base}\nRun${copiedNote}: ${command}`;
}

/** Copies the restart command to the clipboard (best-effort) and returns the formatted hard-stop message. */
export function notifySessionRestart(
	repositoryRoot: string,
	agent: SessionAgent,
	options: NotifySessionRestartOptions = {}
): string {
	const command = buildSessionRestartCommand(
		repositoryRoot,
		agent,
		options.platform
	);
	const clipboardOptions: CopyToClipboardOptions = {
		...(options.env === undefined ? {} : { env: options.env }),
		...(options.platform === undefined
			? {}
			: { platform: options.platform }),
	};
	const isCopied =
		options.copyToClipboard === undefined
			? copyToClipboardBestEffort(command, clipboardOptions)
			: options.copyToClipboard(command);
	return formatSessionRestartMessage(agent, repositoryRoot, {
		copiedToClipboard: isCopied,
		...(options.platform === undefined
			? {}
			: { platform: options.platform }),
	});
}
