/**
 * `neverthrow` wrapper over the builtins-only Spindle downloader
 * (`./download.ts`), used by `scripts/install-tools.ts` and tests.
 */
import { err, ok, type Result, ResultAsync } from "neverthrow";

import {
	ensureAgyStatusline,
	type EnsureAgyStatuslineOptions,
} from "./agyStatusline.ts";
import {
	ensureCodexStatusline,
	type EnsureCodexStatuslineOptions,
} from "./codexStatusline.ts";
import {
	describeSpindleFetchError,
	downloadSpindleBinary,
	downloadSpindlePlugins,
	type Outcome,
	REPOSITORY_ROOT,
	selectSpindlePlatform,
	selectSpindlePlugins,
	type SpindleFetchError,
	type SpindleFetchOptions,
} from "./download.ts";
import {
	disableAgyLegacySuperpowers,
	type DisableAgyLegacySuperpowersOptions,
	disableLegacySuperpowers,
	type DisableLegacySuperpowersOptions,
} from "./legacyPlugins.ts";
import {
	cachedSpindleBinaryPath,
	cachedSpindlePluginsDirectory,
	sha256Hex,
	type SpindleAsset,
	type SpindlePin,
} from "./locate.ts";

export type {
	SpindleAsset,
	SpindleFetchError,
	SpindleFetchOptions,
	SpindlePin,
};
export {
	cachedSpindleBinaryPath,
	cachedSpindlePluginsDirectory,
	describeSpindleFetchError,
	REPOSITORY_ROOT,
	sha256Hex,
};

function toResult<Value>(
	outcome: Outcome<Value, SpindleFetchError>
): Result<Value, SpindleFetchError> {
	return outcome.ok ? ok(outcome.value) : err(outcome.error);
}

/** Selects the pinned Spindle binary entry for `platform`-`arch`, rejecting malformed digests. */
export function resolveSpindlePlatform(
	platform: string,
	arch: string,
	pin: SpindlePin
): Result<SpindleAsset, SpindleFetchError> {
	return toResult(selectSpindlePlatform(platform, arch, pin));
}

/** Validates the pinned Spindle plugins archive entry. */
export function resolveSpindlePlugins(
	pin: SpindlePin
): Result<SpindleAsset, SpindleFetchError> {
	return toResult(selectSpindlePlugins(pin));
}

/** Returns the verified local path to the pinned Spindle binary. */
export function ensureSpindleBinary(
	repositoryRoot: string = REPOSITORY_ROOT,
	overrides: Partial<SpindleFetchOptions> = {}
): ResultAsync<string, SpindleFetchError> {
	return new ResultAsync(
		downloadSpindleBinary(repositoryRoot, overrides).then((outcome) =>
			toResult(outcome)
		)
	);
}

/** Returns the verified local path to the extracted Spindle plugins directory. */
export function ensureSpindlePlugins(
	repositoryRoot: string = REPOSITORY_ROOT,
	overrides: Partial<SpindleFetchOptions> = {}
): ResultAsync<string, SpindleFetchError> {
	return new ResultAsync(
		downloadSpindlePlugins(repositoryRoot, overrides).then((outcome) =>
			toResult(outcome)
		)
	);
}

export type EnsureLegacySuperpowersOptions = DisableLegacySuperpowersOptions &
	DisableAgyLegacySuperpowersOptions;

export type LegacySuperpowersSummary = {
	claude: string[];
	agy: string[];
};

/** Disables legacy `superpowers*` plugins in Claude Code and Antigravity (`agy`). */
export function ensureLegacySuperpowersDisabled(
	repositoryRoot: string = REPOSITORY_ROOT,
	options: EnsureLegacySuperpowersOptions = {}
): Result<LegacySuperpowersSummary, string> {
	const claudeOutcome = disableLegacySuperpowers(repositoryRoot, options);
	const agyOutcome = disableAgyLegacySuperpowers(options);
	const failures: string[] = [];
	if (!claudeOutcome.ok) failures.push(claudeOutcome.reason);
	if (!agyOutcome.ok) failures.push(agyOutcome.reason);
	if (failures.length > 0) {
		return err(failures.join("; "));
	}
	return ok({
		claude: claudeOutcome.ok ? claudeOutcome.disabled : [],
		agy: agyOutcome.ok ? agyOutcome.disabled : [],
	});
}

/** Ensures Antigravity (`agy`) status line wraps Spindle cleanly. */
export function ensureAgyStatuslineConfigured(
	options: EnsureAgyStatuslineOptions = {}
): Result<
	{ changed: boolean; skipped: boolean; settingsPath: string },
	string
> {
	const outcome = ensureAgyStatusline(options);
	return outcome.ok
		? ok({
				changed: outcome.changed,
				skipped: outcome.skipped,
				settingsPath: outcome.settingsPath,
			})
		: err(outcome.reason);
}

/** Ensures Codex CLI MCP status-line provider wraps Spindle cleanly. */
export function ensureCodexStatuslineConfigured(
	options: EnsureCodexStatuslineOptions = {}
): Result<{ changed: boolean; skipped: boolean; configPath: string }, string> {
	const outcome = ensureCodexStatusline(options);
	return outcome.ok
		? ok({
				changed: outcome.changed,
				skipped: outcome.skipped,
				configPath: outcome.configPath,
			})
		: err(outcome.reason);
}
