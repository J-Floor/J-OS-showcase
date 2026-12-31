import { afterEach, describe, expect, test } from "bun:test";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	realpathSync,
	rmSync,
	statSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { git } from "../mirror/test-helpers.ts";

import { SPINDLE_CONTROL_PATH } from "./locate.ts";
import {
	buildSessionRestartCommand,
	copyToClipboardBestEffort,
	detectUnregisteredAgentSession,
	extractHookSessionIds,
	formatSessionRestartMessage,
	hasSpindleHookSession,
	notifySessionRestart,
	recordSpindleHookSession,
	sessionMarkerPath,
	SPINDLE_SESSIONS_CACHE_DIRECTORY,
} from "./sessionMarker.ts";

const temporaryRoots: string[] = [];
const LEAKS_SCRIPT = path.join(import.meta.dir, "..", "leaks.ts");
const CHECK_AFFECTED_SCRIPT = path.join(
	import.meta.dir,
	"..",
	"check-affected.ts"
);

function makeTemporaryRoot(): string {
	const root = mkdtempSync(path.join(tmpdir(), "jos-spindle-session-"));
	temporaryRoots.push(root);
	return realpathSync(root);
}

function makeGitRepository(
	root: string,
	name: string,
	hasSpindle = true
): string {
	const repository = path.join(root, name);
	mkdirSync(repository, { recursive: true });
	git(repository, "init", "-q");
	git(repository, "commit", "-q", "--allow-empty", "-m", "init");
	if (hasSpindle) {
		writeFileSync(path.join(repository, SPINDLE_CONTROL_PATH), "\n");
	}
	return realpathSync(repository);
}

afterEach(() => {
	while (temporaryRoots.length > 0) {
		const directory = temporaryRoots.pop();
		if (directory !== undefined) {
			rmSync(directory, { recursive: true, force: true });
		}
	}
});

describe("sessionMarker persistence and worktree sharing", () => {
	test("records and checks markers per (agent, sessionId) without cross-agent leakage", () => {
		const root = makeTemporaryRoot();
		expect(hasSpindleHookSession(root, "claude", "sess-1")).toBe(false);
		expect(hasSpindleHookSession(root, "claude", "   ")).toBe(false);

		recordSpindleHookSession(root, "claude", "sess-1");
		expect(hasSpindleHookSession(root, "claude", "sess-1")).toBe(true);
		expect(hasSpindleHookSession(root, "codex", "sess-1")).toBe(false);
		expect(hasSpindleHookSession(root, "agy", "sess-1")).toBe(false);
		expect(hasSpindleHookSession(root, "claude", "sess-2")).toBe(false);

		// Empty / whitespace session IDs are ignored and never throw.
		recordSpindleHookSession(root, "claude", "");
		recordSpindleHookSession(root, "claude", "   ");
		expect(existsSync(sessionMarkerPath(root, "claude", "sess-1"))).toBe(
			true
		);

		// Recording again is idempotent.
		recordSpindleHookSession(root, "claude", "sess-1");
		expect(hasSpindleHookSession(root, "claude", "sess-1")).toBe(true);
	});

	test("shares markers between main checkout and linked git worktrees in both directions", () => {
		const root = makeTemporaryRoot();
		const mainRepository = makeGitRepository(root, "main", true);
		const worktreeA = path.join(root, "wt-a");
		const worktreeB = path.join(root, "wt-b");
		git(mainRepository, "worktree", "add", "-q", "--detach", worktreeA);
		git(mainRepository, "worktree", "add", "-q", "--detach", worktreeB);
		const realWorktreeA = realpathSync(worktreeA);
		const realWorktreeB = realpathSync(worktreeB);

		// Recorded in main -> visible in linked worktrees.
		recordSpindleHookSession(mainRepository, "claude", "from-main");
		expect(
			hasSpindleHookSession(realWorktreeA, "claude", "from-main")
		).toBe(true);
		expect(
			hasSpindleHookSession(realWorktreeB, "claude", "from-main")
		).toBe(true);

		// Recorded in a linked worktree -> visible in main AND sibling worktrees.
		recordSpindleHookSession(realWorktreeA, "agy", "from-wt-a");
		expect(hasSpindleHookSession(mainRepository, "agy", "from-wt-a")).toBe(
			true
		);
		expect(hasSpindleHookSession(realWorktreeB, "agy", "from-wt-a")).toBe(
			true
		);
	});

	test("prunes oldest session markers when the directory grows past 200 entries", () => {
		const root = makeTemporaryRoot();
		const sessionsDirectory = path.join(
			root,
			SPINDLE_SESSIONS_CACHE_DIRECTORY
		);
		mkdirSync(sessionsDirectory, { recursive: true });
		const baseTime = 1_700_000_000;
		for (let index = 0; index < 205; index += 1) {
			const filePath = path.join(
				sessionsDirectory,
				`seed-${String(index).padStart(3, "0")}`
			);
			writeFileSync(filePath, "");
			utimesSync(filePath, baseTime + index, baseTime + index);
		}

		recordSpindleHookSession(root, "codex", "fresh-session");
		const remaining = readdirSync(sessionsDirectory);
		expect(remaining.length).toBeLessThanOrEqual(155);
		expect(hasSpindleHookSession(root, "codex", "fresh-session")).toBe(
			true
		);
		expect(existsSync(path.join(sessionsDirectory, "seed-000"))).toBe(
			false
		);
		expect(existsSync(path.join(sessionsDirectory, "seed-204"))).toBe(true);
	});

	test("refreshes mtime of an existing marker when older than 1 hour", () => {
		const root = makeTemporaryRoot();
		recordSpindleHookSession(root, "claude", "long-running");
		const markerPath = sessionMarkerPath(root, "claude", "long-running");
		const twoHoursAgoSeconds = Math.floor(Date.now() / 1000) - 7200;
		utimesSync(markerPath, twoHoursAgoSeconds, twoHoursAgoSeconds);

		recordSpindleHookSession(root, "claude", "long-running");
		expect(statSync(markerPath).mtimeMs).toBeGreaterThan(
			twoHoursAgoSeconds * 1000 + 3_600_000
		);
	});
});

describe("extractHookSessionIds", () => {
	test("extracts and deduplicates stdin and environment IDs per agent", () => {
		expect(
			extractHookSessionIds(
				"agy",
				{
					conversationId: "conv-1",
					rootConversationId: "root-1",
				},
				{
					ANTIGRAVITY_CONVERSATION_ID: "conv-1",
					ANTIGRAVITY_ROOT_CONVERSATION_ID: "root-2",
				}
			)
		).toEqual(["conv-1", "root-1", "root-2"]);

		expect(
			extractHookSessionIds(
				"codex",
				{ session_id: "codex-1" },
				{ CODEX_THREAD_ID: "codex-2" }
			)
		).toEqual(["codex-1", "codex-2"]);

		expect(
			extractHookSessionIds(
				"claude",
				{ session_id: "claude-1" },
				{
					CLAUDE_SESSION_ID: "claude-2",
					ANTIGRAVITY_CONVERSATION_ID: "ignored-agy",
				}
			)
		).toEqual(["claude-1", "claude-2"]);
	});
});

describe("detectUnregisteredAgentSession", () => {
	test("ignores repos without Spindle config, CI, and human terminals", () => {
		const root = makeTemporaryRoot();
		const plainRepository = makeGitRepository(root, "plain", false);
		const spindleRepository = makeGitRepository(root, "spindle", true);

		expect(
			detectUnregisteredAgentSession(plainRepository, {
				ANTIGRAVITY_CONVERSATION_ID: "agy-1",
			})
		).toBeUndefined();

		expect(
			detectUnregisteredAgentSession(spindleRepository, {
				ANTIGRAVITY_CONVERSATION_ID: "agy-1",
				CI: "true",
			})
		).toBeUndefined();

		expect(
			detectUnregisteredAgentSession(spindleRepository, {
				CODEX_THREAD_ID: "codex-1",
				GITHUB_ACTIONS: "true",
			})
		).toBeUndefined();

		expect(
			detectUnregisteredAgentSession(spindleRepository, {})
		).toBeUndefined();
	});

	test("flags unregistered agy, codex, and claude sessions and allows registered ones", () => {
		const root = makeTemporaryRoot();
		const repository = makeGitRepository(root, "repo", true);

		expect(
			detectUnregisteredAgentSession(repository, {
				ANTIGRAVITY_CONVERSATION_ID: "agy-1",
			})
		).toEqual({ agent: "agy", sessionId: "agy-1" });

		// Subagent inherits root conversation registration.
		recordSpindleHookSession(repository, "agy", "agy-root");
		expect(
			detectUnregisteredAgentSession(repository, {
				ANTIGRAVITY_CONVERSATION_ID: "agy-subagent",
				ANTIGRAVITY_ROOT_CONVERSATION_ID: "agy-root",
			})
		).toBeUndefined();

		recordSpindleHookSession(repository, "agy", "agy-1");
		expect(
			detectUnregisteredAgentSession(repository, {
				ANTIGRAVITY_CONVERSATION_ID: "agy-1",
			})
		).toBeUndefined();

		expect(
			detectUnregisteredAgentSession(repository, {
				CODEX_THREAD_ID: "codex-1",
			})
		).toEqual({ agent: "codex", sessionId: "codex-1" });
		recordSpindleHookSession(repository, "codex", "codex-1");
		expect(
			detectUnregisteredAgentSession(repository, {
				CODEX_THREAD_ID: "codex-1",
			})
		).toBeUndefined();

		expect(
			detectUnregisteredAgentSession(repository, {
				CLAUDE_SESSION_ID: "claude-1",
			})
		).toEqual({ agent: "claude", sessionId: "claude-1" });
		recordSpindleHookSession(repository, "claude", "claude-1");
		expect(
			detectUnregisteredAgentSession(repository, {
				CLAUDE_SESSION_ID: "claude-1",
			})
		).toBeUndefined();
	});

	test("formatSessionRestartMessage, buildSessionRestartCommand, and copyToClipboardBestEffort work across platforms", () => {
		expect(formatSessionRestartMessage("agy")).toBe(
			"Spindle replaced Superpowers on main, but this agy session started before Spindle hooks were loaded. Stop immediately and ask the user to start a new session in this repo so Spindle activates."
		);

		const root = makeTemporaryRoot();
		const mainRepository = makeGitRepository(root, "main-checkout", true);
		const worktree = path.join(root, "linked-wt");
		git(mainRepository, "worktree", "add", "-q", "--detach", worktree);

		expect(
			buildSessionRestartCommand(
				realpathSync(worktree),
				"claude",
				"linux"
			)
		).toBe(
			`cd '${mainRepository}' && git pull --ff-only origin main && claude`
		);

		const darwinCalls: string[] = [];
		expect(
			copyToClipboardBestEffort("cmd", {
				platform: "darwin",
				env: {},
				run: (command) => {
					darwinCalls.push(command);
					return true;
				},
			})
		).toBe(true);
		expect(darwinCalls).toEqual(["pbcopy"]);

		const winCalls: string[] = [];
		expect(
			copyToClipboardBestEffort("cmd", {
				platform: "win32",
				env: {},
				run: (command) => {
					winCalls.push(command);
					return true;
				},
			})
		).toBe(true);
		expect(winCalls).toEqual(["clip"]);

		const linuxCalls: string[] = [];
		expect(
			copyToClipboardBestEffort("cmd", {
				platform: "linux",
				env: { WAYLAND_DISPLAY: "wayland-0" },
				run: (command) => {
					linuxCalls.push(command);
					return command === "xsel";
				},
			})
		).toBe(true);
		expect(linuxCalls).toEqual(["wl-copy", "xclip", "xsel"]);

		expect(
			copyToClipboardBestEffort("cmd", {
				platform: "darwin",
				env: { JOS_DISABLE_CLIPBOARD: "1" },
				run: () => {
					throw new Error("clipboard disabled");
				},
			})
		).toBe(false);

		const copiedTexts: string[] = [];
		const notified = notifySessionRestart(mainRepository, "agy", {
			platform: "linux",
			copyToClipboard: (text) => {
				copiedTexts.push(text);
				return true;
			},
		});
		expect(copiedTexts).toEqual([
			`cd '${mainRepository}' && git pull --ff-only origin main && agy`,
		]);
		expect(notified).toContain(
			`Run (copied to clipboard): cd '${mainRepository}' && git pull --ff-only origin main && agy`
		);
	});
});

describe("CLI session gate in leaks.ts and check-affected.ts", () => {
	test.each([
		["leaks.ts", LEAKS_SCRIPT],
		["check-affected.ts", CHECK_AFFECTED_SCRIPT],
	])(
		"%s exits 1 immediately with the restart message for an unregistered agy session",
		(_label, scriptPath) => {
			const root = makeTemporaryRoot();
			const repository = makeGitRepository(root, "repo", true);

			const blocked = Bun.spawnSync([process.execPath, scriptPath], {
				cwd: repository,
				env: {
					PATH: process.env.PATH ?? "",
					ANTIGRAVITY_CONVERSATION_ID: "unhooked-agy-session",
					JOS_DISABLE_CLIPBOARD: "1",
				},
				stdout: "pipe",
				stderr: "pipe",
			});
			expect(blocked.exitCode).toBe(1);
			expect(blocked.stderr.toString()).toContain(
				formatSessionRestartMessage("agy", repository, {
					copiedToClipboard: false,
				})
			);
		}
	);
});
