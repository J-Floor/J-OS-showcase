/**
 * Builtins-only, idempotent helper that wires Spindle's MCP status-line
 * provider into Codex CLI at `$CODEX_HOME/config.toml` (or
 * `~/.codex/config.toml`).
 *
 * - Fast-skips with zero writes when `codex` is absent and `codexHome` does
 *   not exist.
 * - Preserves any previously configured `tui.status_line_provider` by storing
 *   its MCP server command/args in `spindle-statusline-wrapped.json` and
 *   proxying `resources/read` to it while appending Spindle's status segment
 *   in Spindle repos.
 * - Preserves all unrelated TOML sections/comments/permissions and refuses to
 *   clobber malformed TOML.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import {
	CODEX_PROVIDER_SCRIPT_NAME,
	CODEX_STATUSLINE_PROVIDER_CJS,
	CODEX_STATUSLINE_SERVER,
	CODEX_STATUSLINE_TOOL,
	CODEX_WRAPPED_CONFIG_NAME,
} from "./codexProviderTemplate.ts";
import { parseTomlDocument, patchCodexToml } from "./codexToml.ts";
import { isPlainObject } from "./locate.ts";
import {
	EXECUTABLE_FILE_MODE,
	PRIVATE_FILE_MODE,
	readOptionalTextFile,
	resolveStatuslineRuntime,
	writeTextIfChangedAtomically,
} from "./statuslineShared.ts";

export {
	CODEX_PROVIDER_SCRIPT_NAME,
	CODEX_STATUSLINE_SERVER,
	CODEX_STATUSLINE_TOOL,
	CODEX_WRAPPED_CONFIG_NAME,
};

export type EnsureCodexStatuslineOptions = {
	home?: string;
	codexHome?: string;
	env?: Record<string, string | undefined>;
	which?: (binary: string) => string | null;
	runtime?: string;
};

export type EnsureCodexStatuslineResult =
	| { ok: true; changed: boolean; skipped: boolean; configPath: string }
	| { ok: false; reason: string; configPath: string };

type CodexConfigRead =
	| {
			ok: true;
			mode: number;
			rawText: string;
			parsed: Record<string, unknown>;
	  }
	| { ok: false; reason: string };

type WrappedProviderConfig = {
	server: string;
	tool: string;
	command: string;
	args: string[];
	env?: Record<string, string>;
};

function getRecord(
	parent: Record<string, unknown> | undefined,
	key: string
): Record<string, unknown> | undefined {
	if (parent === undefined) return undefined;
	const value = parent[key];
	return isPlainObject(value) ? value : undefined;
}

function getTrimmedString(
	parent: Record<string, unknown> | undefined,
	key: string
): string {
	const value = parent?.[key];
	return typeof value === "string" ? value.trim() : "";
}

function readCodexConfig(configPath: string): CodexConfigRead {
	const file = readOptionalTextFile(configPath, PRIVATE_FILE_MODE);
	if (!file.ok) return file;
	const rawText = file.text ?? "";
	const parsed = parseTomlDocument(rawText, configPath);
	if (!parsed.ok) return parsed;
	return { ok: true, mode: file.mode, rawText, parsed: parsed.parsed };
}

function isAlreadyConfigured(parsed: Record<string, unknown>): boolean {
	const features = getRecord(parsed, "features");
	const provider = getRecord(
		getRecord(parsed, "tui"),
		"status_line_provider"
	);
	const server = getRecord(
		getRecord(parsed, "mcp_servers"),
		CODEX_STATUSLINE_SERVER
	);
	return (
		features?.tui_extensions_statusline === true &&
		provider?.server === CODEX_STATUSLINE_SERVER &&
		provider.tool === CODEX_STATUSLINE_TOOL &&
		server?.enabled === true
	);
}

function extractStringRecord(value: unknown): Record<string, string> {
	const entries: Record<string, string> = {};
	if (!isPlainObject(value)) return entries;
	for (const [key, entry] of Object.entries(value)) {
		if (typeof entry === "string") entries[key] = entry;
	}
	return entries;
}

function extractWrappedProvider(
	parsed: Record<string, unknown>
): WrappedProviderConfig | undefined {
	const provider = getRecord(
		getRecord(parsed, "tui"),
		"status_line_provider"
	);
	const serverName = getTrimmedString(provider, "server");
	if (serverName === "" || serverName === CODEX_STATUSLINE_SERVER) {
		return undefined;
	}
	const serverEntry = getRecord(getRecord(parsed, "mcp_servers"), serverName);
	const command = getTrimmedString(serverEntry, "command");
	if (serverEntry === undefined || command === "") return undefined;

	const toolName =
		getTrimmedString(provider, "tool") || CODEX_STATUSLINE_TOOL;
	const args = Array.isArray(serverEntry.args)
		? serverEntry.args.filter(
				(item): item is string => typeof item === "string"
			)
		: [];
	const environmentEntries = extractStringRecord(serverEntry.env);

	return {
		server: serverName,
		tool: toolName,
		command,
		args,
		...(Object.keys(environmentEntries).length > 0
			? { env: environmentEntries }
			: {}),
	};
}

function resolveCodexHome(options: EnsureCodexStatuslineOptions): string {
	if (options.codexHome !== undefined) return options.codexHome;
	const environment = options.env ?? process.env;
	const configured = environment.CODEX_HOME?.trim() ?? "";
	return configured === ""
		? join(options.home ?? homedir(), ".codex")
		: configured;
}

type CodexWriteContext = {
	codexHome: string;
	configPath: string;
	providerPath: string;
	runtime: string;
	config: { mode: number; rawText: string; parsed: Record<string, unknown> };
};

function writeCodexStatuslineFiles(
	context: CodexWriteContext
): EnsureCodexStatuslineResult {
	const { configPath, providerPath } = context;
	const patched = patchCodexToml(
		context.config.rawText,
		context.runtime,
		providerPath,
		configPath
	);
	if (!patched.ok) {
		return { ok: false, reason: patched.reason, configPath };
	}

	const wrapped = extractWrappedProvider(context.config.parsed);
	if (wrapped !== undefined) {
		const wrappedPath = join(context.codexHome, CODEX_WRAPPED_CONFIG_NAME);
		const wrappedWrite = writeTextIfChangedAtomically(
			wrappedPath,
			`${JSON.stringify(wrapped, null, "\t")}\n`,
			PRIVATE_FILE_MODE
		);
		if (!wrappedWrite.ok) {
			return { ok: false, reason: wrappedWrite.reason, configPath };
		}
	}

	const providerWrite = writeTextIfChangedAtomically(
		providerPath,
		CODEX_STATUSLINE_PROVIDER_CJS,
		EXECUTABLE_FILE_MODE
	);
	if (!providerWrite.ok) {
		return { ok: false, reason: providerWrite.reason, configPath };
	}

	const configWrite = writeTextIfChangedAtomically(
		configPath,
		patched.text,
		context.config.mode
	);
	if (!configWrite.ok) {
		return { ok: false, reason: configWrite.reason, configPath };
	}

	return {
		ok: true,
		changed: configWrite.changed || providerWrite.changed,
		skipped: false,
		configPath,
	};
}

/**
 * Ensures `$CODEX_HOME/config.toml` (or `~/.codex/config.toml`) wires Spindle's
 * MCP status-line provider cleanly. Fast-skips when `codex` is not installed
 * and `codexHome` does not exist.
 */
export function ensureCodexStatusline(
	options: EnsureCodexStatuslineOptions = {}
): EnsureCodexStatuslineResult {
	const which = options.which ?? ((binary: string) => Bun.which(binary));
	const codexHome = resolveCodexHome(options);
	const configPath = join(codexHome, "config.toml");

	if (which("codex") === null && !existsSync(codexHome)) {
		return { ok: true, changed: false, skipped: true, configPath };
	}

	const config = readCodexConfig(configPath);
	if (!config.ok) {
		return { ok: false, reason: config.reason, configPath };
	}

	const providerPath = join(codexHome, CODEX_PROVIDER_SCRIPT_NAME);
	if (isAlreadyConfigured(config.parsed)) {
		const providerWrite = writeTextIfChangedAtomically(
			providerPath,
			CODEX_STATUSLINE_PROVIDER_CJS,
			EXECUTABLE_FILE_MODE
		);
		return providerWrite.ok
			? {
					ok: true,
					changed: providerWrite.changed,
					skipped: false,
					configPath,
				}
			: { ok: false, reason: providerWrite.reason, configPath };
	}

	return writeCodexStatuslineFiles({
		codexHome,
		configPath,
		providerPath,
		runtime: resolveStatuslineRuntime(which, options.runtime),
		config,
	});
}
