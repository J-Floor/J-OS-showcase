/**
 * Builtins-only helper that disables legacy Claude Code `superpowers` and
 * `superpowers-custom` plugins (across any marketplace) inside a repository's
 * `.claude/settings.local.json`.
 *
 * Strictly read-only on the user's global `~/.claude/settings.json` (or
 * `$CLAUDE_CONFIG_DIR/settings.json`): never mutates global user config, and
 * performs zero disk writes when nothing needs changing.
 */
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { isPlainObject } from "./locate.ts";

const LEGACY_SUPERPOWERS_NAMES = new Set(["superpowers", "superpowers-custom"]);
const FILE_MODE_MASK = 0o777;
const AGY_COMMAND_TIMEOUT_MS = 15_000;

export type DisableLegacySuperpowersOptions = {
	env?: Record<string, string | undefined>;
	home?: string;
};

export type DisableLegacySuperpowersResult =
	| {
			ok: true;
			changed: boolean;
			disabled: string[];
			settingsPath: string;
	  }
	| { ok: false; reason: string; settingsPath: string };

type LocalSettingsRead =
	| {
			ok: true;
			mode?: number;
			data: Record<string, unknown>;
			enabledPlugins: Record<string, unknown>;
	  }
	| { ok: false; reason: string };

/** Resolves the user's global Claude Code `settings.json` path. */
export function userClaudeSettingsPath(
	environment: Record<string, string | undefined> = process.env,
	home: string = homedir()
): string {
	const configured = environment.CLAUDE_CONFIG_DIR?.trim() ?? "";
	const configDirectory =
		configured === "" ? join(home, ".claude") : configured;
	return join(configDirectory, "settings.json");
}

/** True when a plugin key names `superpowers` or `superpowers-custom` on any marketplace. */
export function isLegacySuperpowersPluginKey(key: string): boolean {
	const separatorIndex = key.indexOf("@");
	const pluginName =
		separatorIndex === -1 ? key : key.slice(0, separatorIndex);
	return LEGACY_SUPERPOWERS_NAMES.has(pluginName);
}

function enabledLegacyKeys(enabledPlugins: Record<string, unknown>): string[] {
	const keys: string[] = [];
	for (const [key, value] of Object.entries(enabledPlugins)) {
		if (value === true && isLegacySuperpowersPluginKey(key)) {
			keys.push(key);
		}
	}
	return keys;
}

function readGlobalEnabledLegacyKeys(settingsPath: string): string[] {
	// oxlint-disable-next-line no-try -- builtins only; missing or invalid global settings is treated as empty
	try {
		const parsed: unknown = JSON.parse(readFileSync(settingsPath, "utf8"));
		if (!isPlainObject(parsed) || !isPlainObject(parsed.enabledPlugins)) {
			return [];
		}
		return enabledLegacyKeys(parsed.enabledPlugins);
	} catch {
		return [];
	}
}

function isMissingFileError(cause: unknown): boolean {
	return isPlainObject(cause) && cause.code === "ENOENT";
}

function readLocalSettings(settingsPath: string): LocalSettingsRead {
	let rawText: string;
	let mode: number | undefined;
	// oxlint-disable-next-line no-try -- builtins only; distinguish missing file from unreadable file
	try {
		mode = statSync(settingsPath).mode & FILE_MODE_MASK;
		rawText = readFileSync(settingsPath, "utf8");
	} catch (cause) {
		if (isMissingFileError(cause)) {
			return { ok: true, data: {}, enabledPlugins: {} };
		}
		const detail = cause instanceof Error ? cause.message : String(cause);
		return {
			ok: false,
			reason: `could not read ${settingsPath}: ${detail}`,
		};
	}

	let parsed: unknown;
	// oxlint-disable-next-line no-try -- builtins only; refuse to overwrite malformed local settings
	try {
		parsed = JSON.parse(rawText);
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

	const rawEnabled = parsed.enabledPlugins;
	if (rawEnabled !== undefined && !isPlainObject(rawEnabled)) {
		return {
			ok: false,
			reason: `${settingsPath} has a non-object enabledPlugins field`,
		};
	}

	return {
		ok: true,
		mode,
		data: parsed,
		enabledPlugins: rawEnabled ?? {},
	};
}

function writeJsonAtomically(
	targetPath: string,
	payload: Record<string, unknown>,
	mode: number | undefined
): { ok: true } | { ok: false; reason: string } {
	const stagingPath = `${targetPath}.${randomUUID()}.tmp`;
	const serialized = `${JSON.stringify(payload, null, "\t")}\n`;
	// oxlint-disable-next-line no-try -- builtins only; clean up staging file on write or rename failure
	try {
		mkdirSync(dirname(targetPath), { recursive: true });
		writeFileSync(
			stagingPath,
			serialized,
			mode === undefined
				? { encoding: "utf8" }
				: { encoding: "utf8", mode }
		);
		renameSync(stagingPath, targetPath);
		return { ok: true };
	} catch (cause) {
		// oxlint-disable-next-line no-try -- best-effort staging cleanup
		try {
			rmSync(stagingPath, { force: true });
		} catch {
			// Ignore cleanup failure; the primary write error is returned below.
		}
		const detail = cause instanceof Error ? cause.message : String(cause);
		return {
			ok: false,
			reason: `could not write ${targetPath}: ${detail}`,
		};
	}
}

/**
 * Disables any globally or locally enabled `superpowers@*` and
 * `superpowers-custom@*` plugins inside `<repositoryRoot>/.claude/settings.local.json`.
 * Never modifies the user's global Claude settings and performs no disk write
 * when nothing needs changing.
 */
export function disableLegacySuperpowers(
	repositoryRoot: string,
	options: DisableLegacySuperpowersOptions = {}
): DisableLegacySuperpowersResult {
	const settingsPath = join(repositoryRoot, ".claude", "settings.local.json");
	const globalPath = userClaudeSettingsPath(options.env, options.home);
	const globalKeys = readGlobalEnabledLegacyKeys(globalPath);

	const local = readLocalSettings(settingsPath);
	if (!local.ok) {
		return { ok: false, reason: local.reason, settingsPath };
	}

	const localKeys = enabledLegacyKeys(local.enabledPlugins);
	const candidates = new Set([...globalKeys, ...localKeys]);
	const toDisable = [...candidates]
		.filter((key) => local.enabledPlugins[key] !== false)
		.toSorted();

	if (toDisable.length === 0) {
		return { ok: true, changed: false, disabled: [], settingsPath };
	}

	const nextEnabledPlugins: Record<string, unknown> = {
		...local.enabledPlugins,
	};
	for (const key of toDisable) {
		nextEnabledPlugins[key] = false;
	}

	const updatedSettings: Record<string, unknown> = {
		...local.data,
		enabledPlugins: nextEnabledPlugins,
	};

	const written = writeJsonAtomically(
		settingsPath,
		updatedSettings,
		local.mode
	);
	if (!written.ok) {
		return { ok: false, reason: written.reason, settingsPath };
	}

	return {
		ok: true,
		changed: true,
		disabled: toDisable,
		settingsPath,
	};
}

export type CommandExecution = {
	ok: boolean;
	stdout: string;
	stderr: string;
};

export type CommandRunner = (
	command: string,
	args: readonly string[]
) => CommandExecution;

export type DisableAgyLegacySuperpowersOptions = {
	home?: string;
	which?: (binary: string) => string | null;
	runCommand?: CommandRunner;
};

export type DisableAgyLegacySuperpowersResult =
	| { ok: true; changed: boolean; disabled: string[] }
	| { ok: false; reason: string };

function defaultCommandRunner(
	command: string,
	args: readonly string[]
): CommandExecution {
	const result = spawnSync(command, [...args], {
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
		timeout: AGY_COMMAND_TIMEOUT_MS,
	});
	if (result.error !== undefined) {
		return { ok: false, stdout: "", stderr: result.error.message };
	}
	return {
		ok: result.status === 0,
		stdout: result.stdout,
		stderr: result.stderr,
	};
}

function hasAgyLegacyPluginDirectory(home: string): boolean {
	const pluginsDirectory = join(home, ".gemini", "config", "plugins");
	// oxlint-disable-next-line no-try -- builtins only; missing or unreadable plugins dir means fast no-op
	try {
		return readdirSync(pluginsDirectory).some((entry) =>
			isLegacySuperpowersPluginKey(entry)
		);
	} catch {
		return false;
	}
}

function parseEnabledAgyLegacyPlugins(
	stdout: string
): { ok: true; names: string[] } | { ok: false; reason: string } {
	let parsed: unknown;
	// oxlint-disable-next-line no-try -- builtins only; guard against unexpected CLI output
	try {
		parsed = JSON.parse(stdout);
	} catch (cause) {
		const detail = cause instanceof Error ? cause.message : String(cause);
		return {
			ok: false,
			reason: `could not parse \`agy plugin list --json\`: ${detail}`,
		};
	}
	if (!Array.isArray(parsed)) {
		return {
			ok: false,
			reason: "`agy plugin list --json` did not return a JSON array",
		};
	}
	const names = new Set<string>();
	for (const entry of parsed) {
		if (
			isPlainObject(entry) &&
			entry.enabled === true &&
			typeof entry.name === "string" &&
			isLegacySuperpowersPluginKey(entry.name)
		) {
			names.add(entry.name);
		}
	}
	return { ok: true, names: [...names].toSorted() };
}

function disableNamedAgyPlugins(
	agyBinary: string,
	names: readonly string[],
	runCommand: CommandRunner
): DisableAgyLegacySuperpowersResult {
	const failures: string[] = [];
	const disabled: string[] = [];
	for (const name of names) {
		const result = runCommand(agyBinary, ["plugin", "disable", name]);
		if (result.ok) {
			disabled.push(name);
		} else {
			const detail = result.stderr.trim() || "non-zero exit status";
			failures.push(`\`agy plugin disable ${name}\` failed: ${detail}`);
		}
	}
	return failures.length > 0
		? { ok: false, reason: failures.join("; ") }
		: { ok: true, changed: true, disabled };
}

function listEnabledAgyLegacyPlugins(
	agyBinary: string,
	runCommand: CommandRunner
): { ok: true; names: string[] } | { ok: false; reason: string } {
	const listed = runCommand(agyBinary, ["plugin", "list", "--json"]);
	if (!listed.ok) {
		const detail = listed.stderr.trim() || "non-zero exit status";
		return {
			ok: false,
			reason: `\`agy plugin list --json\` failed: ${detail}`,
		};
	}
	return parseEnabledAgyLegacyPlugins(listed.stdout);
}

/**
 * Disables any enabled `superpowers` or `superpowers-custom` plugins in
 * Antigravity (`agy`). Fast-paths with zero subprocesses when `agy` is absent
 * or `~/.gemini/config/plugins` has no matching directory.
 */
export function disableAgyLegacySuperpowers(
	options: DisableAgyLegacySuperpowersOptions = {}
): DisableAgyLegacySuperpowersResult {
	const home = options.home ?? homedir();
	const which = options.which ?? ((binary: string) => Bun.which(binary));
	const agyBinary = which("agy");
	if (agyBinary === null || !hasAgyLegacyPluginDirectory(home)) {
		return { ok: true, changed: false, disabled: [] };
	}

	const runCommand = options.runCommand ?? defaultCommandRunner;
	const enabled = listEnabledAgyLegacyPlugins(agyBinary, runCommand);
	if (!enabled.ok) return enabled;
	if (enabled.names.length === 0) {
		return { ok: true, changed: false, disabled: [] };
	}

	return disableNamedAgyPlugins(agyBinary, enabled.names, runCommand);
}
