/**
 * Builtins-only, idempotent helper that wires Spindle's status line into
 * Antigravity (`agy`) at `~/.gemini/antigravity-cli/settings.json`.
 *
 * - Fast-skips with zero writes when `agy` is absent and
 *   `~/.gemini/antigravity-cli` does not exist.
 * - Preserves any existing custom `statusLine.command` by wrapping it cleanly
 *   (delegating directly to it in non-Spindle repos).
 * - Preserves `0o600` permissions, all unrelated keys, and refuses to clobber
 *   malformed JSON.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { isPlainObject } from "./locate.ts";
import {
	EXECUTABLE_FILE_MODE,
	PRIVATE_FILE_MODE,
	quoteShellPath,
	readOptionalTextFile,
	resolveStatuslineRuntime,
	SPINDLE_RESOLVER_CJS,
	writeTextIfChangedAtomically,
} from "./statuslineShared.ts";

export const AGY_STATUSLINE_WRAPPER_NAME = "spindle-statusline.cjs";
export const AGY_WRAPPED_CONFIG_NAME = "spindle-statusline-wrapped.json";

const EXISTING_SPINDLE_PATTERN =
	/\bspindle-statusline\.cjs\b|\bspindle-hook\.ts\b|(?:^|[\s/\\"'`;&|(])spindle(?:\.exe)?["']?\s+statusline\b/u;

export type EnsureAgyStatuslineOptions = {
	home?: string;
	env?: Record<string, string | undefined>;
	which?: (binary: string) => string | null;
	runtime?: string;
	platform?: string;
};

export type EnsureAgyStatuslineResult =
	| { ok: true; changed: boolean; skipped: boolean; settingsPath: string }
	| { ok: false; reason: string; settingsPath: string };

type SettingsRead =
	| { ok: true; mode: number; data: Record<string, unknown> }
	| { ok: false; reason: string };

function readAgySettings(settingsPath: string): SettingsRead {
	const file = readOptionalTextFile(settingsPath, PRIVATE_FILE_MODE);
	if (!file.ok) return file;
	if (file.text === undefined) {
		return { ok: true, mode: file.mode, data: {} };
	}

	let parsed: unknown;
	// oxlint-disable-next-line no-try -- builtins only; refuse to clobber malformed settings.json
	try {
		parsed = JSON.parse(file.text);
	} catch (cause) {
		const detail = cause instanceof Error ? cause.message : String(cause);
		return {
			ok: false,
			reason: `could not parse ${settingsPath}: ${detail}`,
		};
	}
	if (!isPlainObject(parsed)) {
		return {
			ok: false,
			reason: `${settingsPath} must contain a JSON object`,
		};
	}
	return { ok: true, mode: file.mode, data: parsed };
}

const AGY_WRAPPER_HEADER = [
	"#!/usr/bin/env node",
	"'use strict';",
	"// Managed by Spindle (scripts/spindle/agyStatusline.ts) — safe to regenerate.",
	"const { spawnSync } = require('node:child_process');",
	"const fs = require('node:fs');",
	"const path = require('node:path');",
].join("\n");

/** Generates the self-contained CommonJS wrapper installed for `agy` statusLine. */
export function renderAgyStatuslineWrapper(): string {
	return `${AGY_WRAPPER_HEADER}
const WRAPPED_CONFIG_PATH = path.join(__dirname, ${JSON.stringify(AGY_WRAPPED_CONFIG_NAME)});
const WRAPPER_TIMEOUT_MS = 2500;
const RECURSION_GUARD_ENV = 'SPINDLE_STATUSLINE_WRAPPER_ACTIVE';

${SPINDLE_RESOLVER_CJS}

function readWrappedCommand() {
	try {
		const parsed = JSON.parse(fs.readFileSync(WRAPPED_CONFIG_PATH, 'utf8'));
		if (parsed && typeof parsed.command === 'string') {
			const trimmed = parsed.command.trim();
			if (trimmed && !/\\bspindle-statusline\\.cjs\\b/.test(trimmed)) return trimmed;
		}
	} catch {
		// No wrapped status line command.
	}
	return null;
}

function resolveWorkspaceDir(stdinBuffer) {
	try {
		const state = JSON.parse(stdinBuffer.toString('utf8'));
		if (state && typeof state === 'object') {
			const workspaceDir = state.workspace && state.workspace.current_dir;
			if (typeof workspaceDir === 'string' && workspaceDir.trim()) return workspaceDir.trim();
			if (typeof state.cwd === 'string' && state.cwd.trim()) return state.cwd.trim();
		}
	} catch {
		// Fall back to process.cwd() when stdin is empty or non-JSON.
	}
	return process.cwd();
}

function run() {
	if (process.env[RECURSION_GUARD_ENV] === '1') {
		process.exit(0);
	}
	let stdinBuffer = Buffer.alloc(0);
	try {
		stdinBuffer = fs.readFileSync(0);
	} catch {
		// Ignore missing stdin.
	}
	const workspaceDir = resolveWorkspaceDir(stdinBuffer);
	const wrappedCommand = readWrappedCommand();
	const project = findProjectRoot(workspaceDir);
	const childEnv = { ...process.env, [RECURSION_GUARD_ENV]: '1' };

	if (project && project.hasSpindleConfig) {
		const spindleBinary = resolveSpindleBinary(project.root);
		if (spindleBinary) {
			const args = wrappedCommand
				? ['statusline', '--wrap-command', wrappedCommand]
				: ['statusline'];
			const result = spawnSync(spindleBinary, args, {
				cwd: workspaceDir,
				env: childEnv,
				input: stdinBuffer,
				timeout: WRAPPER_TIMEOUT_MS,
				stdio: ['pipe', 'inherit', 'inherit'],
			});
			process.exit(typeof result.status === 'number' ? result.status : 0);
		}
	}

	if (wrappedCommand) {
		const result = spawnSync(wrappedCommand, {
			shell: true,
			cwd: workspaceDir,
			env: childEnv,
			input: stdinBuffer,
			timeout: WRAPPER_TIMEOUT_MS,
			stdio: ['pipe', 'inherit', 'inherit'],
		});
		process.exit(typeof result.status === 'number' ? result.status : 0);
	}
}

run();
`;
}

function extractExistingCommand(statusLine: unknown): {
	existingObject: Record<string, unknown> | undefined;
	command: string;
} {
	if (!isPlainObject(statusLine)) {
		return { existingObject: undefined, command: "" };
	}
	const command =
		typeof statusLine.command === "string" ? statusLine.command.trim() : "";
	const isCommandType =
		statusLine.type === undefined || statusLine.type === "command";
	return {
		existingObject: statusLine,
		command: isCommandType ? command : "",
	};
}

function refreshExistingWrapper(
	command: string,
	wrapperPath: string,
	settingsPath: string
): EnsureAgyStatuslineResult {
	if (!command.includes(AGY_STATUSLINE_WRAPPER_NAME)) {
		return { ok: true, changed: false, skipped: false, settingsPath };
	}
	const wrapperWrite = writeTextIfChangedAtomically(
		wrapperPath,
		renderAgyStatuslineWrapper(),
		EXECUTABLE_FILE_MODE
	);
	return wrapperWrite.ok
		? {
				ok: true,
				changed: wrapperWrite.changed,
				skipped: false,
				settingsPath,
			}
		: { ok: false, reason: wrapperWrite.reason, settingsPath };
}

function buildNextStatusLine(
	existingObject: Record<string, unknown> | undefined,
	existingCommand: string,
	wrapperCommand: string
): Record<string, unknown> {
	const base: Record<string, unknown> = {
		...(existingObject ?? {}),
		type: "command",
		command: wrapperCommand,
		enabled: true,
	};
	if (existingCommand === "") {
		base.stack_with_default = true;
	}
	return base;
}

type AgyWriteContext = {
	agyDirectory: string;
	settingsPath: string;
	settings: { mode: number; data: Record<string, unknown> };
	existingObject: Record<string, unknown> | undefined;
	existingCommand: string;
	wrapperCommand: string;
};

function writeAgyStatuslineFiles(
	context: AgyWriteContext
): EnsureAgyStatuslineResult {
	const { settingsPath } = context;
	if (context.existingCommand !== "") {
		const wrappedConfigPath = join(
			context.agyDirectory,
			AGY_WRAPPED_CONFIG_NAME
		);
		const wrappedWrite = writeTextIfChangedAtomically(
			wrappedConfigPath,
			`${JSON.stringify({ command: context.existingCommand }, null, "\t")}\n`,
			PRIVATE_FILE_MODE
		);
		if (!wrappedWrite.ok) {
			return { ok: false, reason: wrappedWrite.reason, settingsPath };
		}
	}

	const wrapperPath = join(context.agyDirectory, AGY_STATUSLINE_WRAPPER_NAME);
	const wrapperWrite = writeTextIfChangedAtomically(
		wrapperPath,
		renderAgyStatuslineWrapper(),
		EXECUTABLE_FILE_MODE
	);
	if (!wrapperWrite.ok) {
		return { ok: false, reason: wrapperWrite.reason, settingsPath };
	}

	const nextSettings: Record<string, unknown> = {
		...context.settings.data,
		statusLine: buildNextStatusLine(
			context.existingObject,
			context.existingCommand,
			context.wrapperCommand
		),
	};
	const settingsWrite = writeTextIfChangedAtomically(
		settingsPath,
		`${JSON.stringify(nextSettings, null, "\t")}\n`,
		context.settings.mode
	);
	if (!settingsWrite.ok) {
		return { ok: false, reason: settingsWrite.reason, settingsPath };
	}

	return {
		ok: true,
		changed: settingsWrite.changed || wrapperWrite.changed,
		skipped: false,
		settingsPath,
	};
}

function resolveAgyDirectory(options: EnsureAgyStatuslineOptions): string {
	const environment = options.env ?? process.env;
	const configured = environment.ANTIGRAVITY_APP_DATA_DIR?.trim() ?? "";
	return configured === ""
		? join(options.home ?? homedir(), ".gemini", "antigravity-cli")
		: configured;
}

/**
 * Ensures `$ANTIGRAVITY_APP_DATA_DIR/settings.json` (or
 * `~/.gemini/antigravity-cli/settings.json`) wires Spindle's status-line
 * wrapper cleanly. Fast-skips when `agy` is not installed and its config dir
 * does not exist.
 */
export function ensureAgyStatusline(
	options: EnsureAgyStatuslineOptions = {}
): EnsureAgyStatuslineResult {
	const which = options.which ?? ((binary: string) => Bun.which(binary));
	const agyDirectory = resolveAgyDirectory(options);
	const settingsPath = join(agyDirectory, "settings.json");

	if (which("agy") === null && !existsSync(agyDirectory)) {
		return { ok: true, changed: false, skipped: true, settingsPath };
	}

	const settings = readAgySettings(settingsPath);
	if (!settings.ok) {
		return { ok: false, reason: settings.reason, settingsPath };
	}

	const wrapperPath = join(agyDirectory, AGY_STATUSLINE_WRAPPER_NAME);
	const { existingObject, command } = extractExistingCommand(
		settings.data.statusLine
	);
	if (command !== "" && EXISTING_SPINDLE_PATTERN.test(command)) {
		return refreshExistingWrapper(command, wrapperPath, settingsPath);
	}

	const runtime = resolveStatuslineRuntime(which, options.runtime);
	const platform = options.platform ?? process.platform;
	const wrapperCommand = `${quoteShellPath(runtime, platform)} ${quoteShellPath(wrapperPath, platform)}`;

	return writeAgyStatuslineFiles({
		agyDirectory,
		settingsPath,
		settings,
		existingObject,
		existingCommand: command,
		wrapperCommand,
	});
}
