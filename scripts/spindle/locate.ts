/**
 * Synchronous, builtins-only Spindle binary and plugins locator shared by
 * `scripts/spindle-hook.ts`, `scripts/spindle/download.ts`, and
 * `scripts/agent-guard.ts`. Because hooks may run before `bun install`
 * finishes, this module uses only Node builtins and never imports packages
 * from `node_modules`.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	accessSync,
	constants,
	existsSync,
	readFileSync,
	statSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

export const SPINDLE_BINARY_CACHE_DIRECTORY = join(".cache", "spindle");
export const SPINDLE_SESSIONS_DIRECTORY_NAME = "sessions";
export const SPINDLE_PLUGINS_CACHE_DIRECTORY = join(
	".cache",
	"spindle-plugins"
);
export const SPINDLE_PLUGINS_MARKER = ".sha256";
export const SPINDLE_PIN_PATH = join("scripts", "spindle", "pin.json");
export const SPINDLE_CONTROL_PATH = ".spindle.toml";
export const HEX_SHA256 = /^[0-9a-f]{64}$/u;

export type SpindleAsset = {
	asset: string;
	sha256: string;
};

export type SpindlePin = {
	repo: string;
	tag: string;
	platforms: Record<string, SpindleAsset | undefined>;
	plugins: SpindleAsset;
};

export type LocateResult =
	| { ok: true; binary: string; source: "env" | "cache" }
	| { ok: false; reason: string };

export function sha256Hex(bytes: Uint8Array): string {
	return createHash("sha256").update(bytes).digest("hex");
}

export function spindleBinaryName(platform: string = process.platform): string {
	return platform === "win32" ? "spindle.exe" : "spindle";
}

export function spindleCurrentLinkName(
	platform: string = process.platform
): string {
	return platform === "win32" ? "current.exe" : "current";
}

export function cachedSpindleBinaryPath(
	repositoryRoot: string,
	sha256: string,
	platform: string = process.platform
): string {
	return join(
		repositoryRoot,
		SPINDLE_BINARY_CACHE_DIRECTORY,
		sha256,
		spindleBinaryName(platform)
	);
}

export function cachedSpindleCurrentLinkPath(
	repositoryRoot: string,
	platform: string = process.platform
): string {
	return join(
		repositoryRoot,
		SPINDLE_BINARY_CACHE_DIRECTORY,
		spindleCurrentLinkName(platform)
	);
}

export function cachedSpindlePluginsDirectory(repositoryRoot: string): string {
	return join(repositoryRoot, SPINDLE_PLUGINS_CACHE_DIRECTORY);
}

export function isExecutableFile(
	filePath: string,
	platform: string = process.platform
): boolean {
	// oxlint-disable-next-line no-try -- builtins only; a missing or unreadable path is not executable
	try {
		if (!statSync(filePath).isFile()) return false;
		if (platform !== "win32") {
			accessSync(filePath, constants.X_OK);
		}
		return true;
	} catch {
		return false;
	}
}

export function hasSpindleConfig(repositoryRoot: string): boolean {
	return (
		existsSync(join(repositoryRoot, SPINDLE_PIN_PATH)) ||
		existsSync(join(repositoryRoot, SPINDLE_CONTROL_PATH))
	);
}

/** Resolves the main checkout root when `repositoryRoot` is a linked git worktree. */
export function resolveMainWorktreeRoot(
	repositoryRoot: string
): string | undefined {
	const gitEntryPath = join(repositoryRoot, ".git");
	// oxlint-disable-next-line no-try -- builtins only; a missing path is not a linked worktree
	try {
		if (!statSync(gitEntryPath).isFile()) {
			return undefined;
		}
	} catch {
		return undefined;
	}
	const result = spawnSync(
		// oxlint-disable-next-line no-os-command-from-path -- the developer's own git, as every repo script uses
		"git",
		[
			"-C",
			repositoryRoot,
			"rev-parse",
			"--path-format=absolute",
			"--git-common-dir",
		],
		{ encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
	);
	if (result.status !== 0) return undefined;
	const commonDirectory = result.stdout.trim();
	if (basename(commonDirectory) !== ".git") return undefined;
	const mainRoot = dirname(commonDirectory);
	return mainRoot === repositoryRoot ? undefined : mainRoot;
}

/** Cache roots in lookup priority: the active checkout first, then the main checkout for linked worktrees. */
export function cacheRootsFor(repositoryRoot: string): string[] {
	const mainRoot = resolveMainWorktreeRoot(repositoryRoot);
	return mainRoot === undefined
		? [repositoryRoot]
		: [repositoryRoot, mainRoot];
}

export function isPlainObject(
	value: unknown
): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSpindleAsset(value: unknown): value is SpindleAsset {
	return (
		isPlainObject(value) &&
		typeof value.asset === "string" &&
		typeof value.sha256 === "string"
	);
}

function isSpindlePin(value: unknown): value is SpindlePin {
	if (
		!isPlainObject(value) ||
		typeof value.repo !== "string" ||
		typeof value.tag !== "string" ||
		!isPlainObject(value.platforms) ||
		!isSpindleAsset(value.plugins)
	) {
		return false;
	}
	return Object.values(value.platforms).every((entry) =>
		isSpindleAsset(entry)
	);
}

export function readSpindlePin(
	repositoryRoot: string
): { ok: true; pin: SpindlePin } | { ok: false; reason: string } {
	const pinPath = join(repositoryRoot, SPINDLE_PIN_PATH);
	// oxlint-disable-next-line no-try -- builtins only; missing or invalid pin.json fails closed
	try {
		const parsed: unknown = JSON.parse(readFileSync(pinPath, "utf8"));
		if (!isSpindlePin(parsed)) {
			return {
				ok: false,
				reason: `invalid Spindle pin manifest at ${SPINDLE_PIN_PATH}`,
			};
		}
		return { ok: true, pin: parsed };
	} catch (cause) {
		const detail = cause instanceof Error ? cause.message : String(cause);
		return {
			ok: false,
			reason: `could not read ${SPINDLE_PIN_PATH}: ${detail}`,
		};
	}
}

function hasVerifiedPluginsMarkerAt(
	root: string,
	expectedSha256: string
): boolean {
	const markerPath = join(
		cachedSpindlePluginsDirectory(root),
		SPINDLE_PLUGINS_MARKER
	);
	// oxlint-disable-next-line no-try -- builtins only; missing or unreadable marker means plugins are not cached
	try {
		return readFileSync(markerPath, "utf8").trim() === expectedSha256;
	} catch {
		return false;
	}
}

export function hasVerifiedSpindlePlugins(
	repositoryRoot: string,
	expectedSha256: string
): boolean {
	if (!HEX_SHA256.test(expectedSha256)) return false;
	return cacheRootsFor(repositoryRoot).some((root) =>
		hasVerifiedPluginsMarkerAt(root, expectedSha256)
	);
}

export type LocateOptions = {
	env?: Record<string, string | undefined>;
	platform?: string;
	arch?: string;
	pin?: SpindlePin;
};

type CachedCheck =
	| { status: "ok"; binary: string }
	| { status: "missing"; reason: string }
	| { status: "tampered"; reason: string };

function checkCachedBinarySync(
	binaryPath: string,
	expectedSha256: string,
	platform: string
): CachedCheck {
	if (!isExecutableFile(binaryPath, platform)) {
		return {
			status: "missing",
			reason: `cached spindle binary not found at ${binaryPath}`,
		};
	}
	// oxlint-disable-next-line no-try -- builtins only; unreadable cached binary fails closed
	try {
		const actual = sha256Hex(readFileSync(binaryPath));
		if (actual !== expectedSha256) {
			return {
				status: "tampered",
				reason: `cached spindle binary digest mismatch at ${binaryPath}`,
			};
		}
		return { status: "ok", binary: binaryPath };
	} catch (cause) {
		const detail = cause instanceof Error ? cause.message : String(cause);
		return {
			status: "tampered",
			reason: `could not verify cached spindle binary: ${detail}`,
		};
	}
}

function locateFromCache(
	repositoryRoot: string,
	platform: string,
	arch: string,
	pin: SpindlePin
): LocateResult {
	const platformKey = `${platform}-${arch}`;
	const entry = pin.platforms[platformKey];
	if (entry === undefined) {
		return {
			ok: false,
			reason: `no pinned spindle binary for ${platformKey}`,
		};
	}
	if (!HEX_SHA256.test(entry.sha256)) {
		return {
			ok: false,
			reason: `pinned sha256 for ${platformKey} is invalid (${entry.sha256})`,
		};
	}

	let firstMissingReason = "";
	for (const root of cacheRootsFor(repositoryRoot)) {
		const binaryPath = cachedSpindleBinaryPath(
			root,
			entry.sha256,
			platform
		);
		const checked = checkCachedBinarySync(
			binaryPath,
			entry.sha256,
			platform
		);
		if (checked.status === "ok") {
			return { ok: true, binary: checked.binary, source: "cache" };
		}
		if (checked.status === "tampered") {
			return { ok: false, reason: checked.reason };
		}
		if (firstMissingReason === "") {
			firstMissingReason = checked.reason;
		}
	}
	return { ok: false, reason: firstMissingReason };
}

export function locateInstalledSpindle(
	repositoryRoot: string,
	options: LocateOptions = {}
): LocateResult {
	const environment = options.env ?? process.env;
	const platform = options.platform ?? process.platform;
	const arch = options.arch ?? process.arch;

	const environmentBinary = environment.SPINDLE_BIN?.trim();
	if (environmentBinary) {
		return isExecutableFile(environmentBinary, platform)
			? { ok: true, binary: environmentBinary, source: "env" }
			: {
					ok: false,
					reason: `SPINDLE_BIN (${environmentBinary}) is not an executable file`,
				};
	}

	const pinResult =
		options.pin === undefined
			? readSpindlePin(repositoryRoot)
			: { ok: true as const, pin: options.pin };
	if (!pinResult.ok) return pinResult;

	return locateFromCache(repositoryRoot, platform, arch, pinResult.pin);
}

/** Verifies both the Spindle binary and (unless `SPINDLE_BIN` is set) the pinned plugins bundle. */
export function verifySpindleReady(
	repositoryRoot: string,
	options: LocateOptions = {}
): LocateResult {
	const located = locateInstalledSpindle(repositoryRoot, options);
	if (!located.ok || located.source === "env") {
		return located;
	}
	const pinResult =
		options.pin === undefined
			? readSpindlePin(repositoryRoot)
			: { ok: true as const, pin: options.pin };
	if (!pinResult.ok) return pinResult;
	if (
		!hasVerifiedSpindlePlugins(repositoryRoot, pinResult.pin.plugins.sha256)
	) {
		return {
			ok: false,
			reason: "spindle plugins are not installed or digest does not match pin.json",
		};
	}
	return located;
}
