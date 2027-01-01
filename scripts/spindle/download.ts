/* oxlint-disable max-lines -- cohesive builtins-only downloader, verifier, and atomic cache installer for Spindle binary and plugins */
/**
 * Builtins-only Spindle binary and plugins downloader/extractor. Uses plain
 * tagged-union outcomes (zero `node_modules` imports) so `scripts/spindle-hook.ts`
 * can auto-install Spindle even on a fresh checkout before `bun install` runs.
 * `scripts/spindle/fetch.ts` wraps this core in `neverthrow` `ResultAsync` for
 * `scripts/install-tools.ts`.
 */
import { randomUUID } from "node:crypto";
import {
	chmod,
	mkdir,
	readdir,
	readFile,
	readlink,
	rename,
	rm,
	stat,
	symlink,
	writeFile,
} from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
	cachedSpindleBinaryPath,
	cachedSpindleCurrentLinkPath,
	cachedSpindlePluginsDirectory,
	HEX_SHA256,
	sha256Hex,
	SPINDLE_BINARY_CACHE_DIRECTORY,
	SPINDLE_PLUGINS_MARKER,
	SPINDLE_SESSIONS_DIRECTORY_NAME,
	spindleBinaryName,
	spindleCurrentLinkName,
	type SpindleAsset,
	type SpindlePin,
} from "./locate.ts";
import pinManifest from "./pin.json";

const MODULE_DIRECTORY = dirname(fileURLToPath(import.meta.url));
export const REPOSITORY_ROOT = resolve(MODULE_DIRECTORY, "../..");

export const DEFAULT_DOWNLOAD_TIMEOUT_MS = 45_000;
const EXECUTABLE_MODE = 0o755;

export type Outcome<Value, Failure> =
	| { ok: true; value: Value }
	| { ok: false; error: Failure };

export type SpindleFetchError =
	| { kind: "UnsupportedPlatform"; platformKey: string }
	| { kind: "InvalidDigest"; target: string; digest: string }
	| { kind: "DownloadFailed"; url: string; reason: string }
	| { kind: "DigestMismatch"; url: string; expected: string; actual: string }
	| { kind: "ExtractFailed"; reason: string }
	| { kind: "StorageFailed"; reason: string };

export type SpindleFetchOptions = {
	fetch: (url: string) => Promise<Response>;
	platform: string;
	arch: string;
	pin: SpindlePin;
	timeoutMs?: number;
	onStatus?: (message: string) => void;
};

function describeError(cause: unknown): string {
	return cause instanceof Error ? cause.message : String(cause);
}

function capturePromise<Value>(
	promise: Promise<Value>
): Promise<Outcome<Value, unknown>> {
	return promise.then(
		(value) => ({ ok: true as const, value }),
		(error: unknown) => ({ ok: false as const, error })
	);
}

function storageFailure(cause: unknown): Outcome<never, SpindleFetchError> {
	return {
		ok: false,
		error: { kind: "StorageFailed", reason: describeError(cause) },
	};
}

/** Selects the pinned Spindle binary entry for `platform`-`arch`, rejecting malformed digests. */
export function selectSpindlePlatform(
	platform: string,
	arch: string,
	pin: SpindlePin
): Outcome<SpindleAsset, SpindleFetchError> {
	const platformKey = `${platform}-${arch}`;
	const entry = pin.platforms[platformKey];
	if (entry === undefined) {
		return {
			ok: false,
			error: { kind: "UnsupportedPlatform", platformKey },
		};
	}
	if (!HEX_SHA256.test(entry.sha256)) {
		return {
			ok: false,
			error: {
				kind: "InvalidDigest",
				target: platformKey,
				digest: entry.sha256,
			},
		};
	}
	return { ok: true, value: entry };
}

/** Validates the pinned Spindle plugins archive entry. */
export function selectSpindlePlugins(
	pin: SpindlePin
): Outcome<SpindleAsset, SpindleFetchError> {
	if (!HEX_SHA256.test(pin.plugins.sha256)) {
		return {
			ok: false,
			error: {
				kind: "InvalidDigest",
				target: "plugins",
				digest: pin.plugins.sha256,
			},
		};
	}
	return { ok: true, value: pin.plugins };
}

/** Human-readable error message for Spindle fetch failures. */
export function describeSpindleFetchError(error: SpindleFetchError): string {
	switch (error.kind) {
		case "UnsupportedPlatform":
			return `no pinned spindle binary for ${error.platformKey}`;
		case "InvalidDigest":
			return `pinned sha256 for ${error.target} is invalid (${error.digest})`;
		case "DownloadFailed":
			return `failed to download ${error.url}: ${error.reason}`;
		case "DigestMismatch":
			return `sha256 mismatch for ${error.url}: expected ${error.expected}, got ${error.actual}`;
		case "ExtractFailed":
			return `failed to extract spindle plugins: ${error.reason}`;
		case "StorageFailed":
			return `failed to cache spindle asset: ${error.reason}`;
	}
}

function releaseAssetUrl(pin: SpindlePin, asset: string): string {
	return `https://github.com/${pin.repo}/releases/download/${pin.tag}/${asset}`;
}

async function verifyCachedFile(
	filePath: string,
	expectedDigest: string
): Promise<boolean> {
	const bytes = await capturePromise(readFile(filePath));
	return bytes.ok && sha256Hex(bytes.value) === expectedDigest;
}

async function verifyPluginsMarker(
	pluginsDirectory: string,
	expectedDigest: string
): Promise<boolean> {
	const markerPath = join(pluginsDirectory, SPINDLE_PLUGINS_MARKER);
	const marker = await capturePromise(readFile(markerPath, "utf8"));
	return marker.ok && marker.value.trim() === expectedDigest;
}

async function downloadVerifiedBytes(
	url: string,
	expectedDigest: string,
	fetchImpl: (url: string) => Promise<Response>
): Promise<Outcome<Uint8Array, SpindleFetchError>> {
	const responseOutcome = await capturePromise(fetchImpl(url));
	if (!responseOutcome.ok) {
		return {
			ok: false,
			error: {
				kind: "DownloadFailed",
				url,
				reason: describeError(responseOutcome.error),
			},
		};
	}
	const response = responseOutcome.value;
	if (!response.ok) {
		return {
			ok: false,
			error: {
				kind: "DownloadFailed",
				url,
				reason: `HTTP ${response.status}`,
			},
		};
	}
	const bytesOutcome = await capturePromise(response.bytes());
	if (!bytesOutcome.ok) {
		return {
			ok: false,
			error: {
				kind: "DownloadFailed",
				url,
				reason: describeError(bytesOutcome.error),
			},
		};
	}
	const actual = sha256Hex(bytesOutcome.value);
	if (actual !== expectedDigest) {
		return {
			ok: false,
			error: {
				kind: "DigestMismatch",
				url,
				expected: expectedDigest,
				actual,
			},
		};
	}
	return { ok: true, value: bytesOutcome.value };
}

async function replaceSymlinkAtomically(
	target: string,
	linkPath: string,
	platform: string
): Promise<void> {
	const existing = await capturePromise(readlink(linkPath));
	if (existing.ok && existing.value === target) {
		return;
	}
	const stagingLink = `${linkPath}.${randomUUID()}.tmp`;
	const symlinkType = platform === "win32" ? "file" : undefined;
	const linked = await capturePromise(
		symlink(target, stagingLink, symlinkType).then(() =>
			rename(stagingLink, linkPath)
		)
	);
	if (!linked.ok) {
		await capturePromise(rm(stagingLink, { force: true }));
	}
}

async function maintainBinarySymlinks(
	repositoryRoot: string,
	digest: string,
	binaryPath: string,
	platform: string
): Promise<void> {
	const currentLinkPath = cachedSpindleCurrentLinkPath(
		repositoryRoot,
		platform
	);
	const currentTarget = join(digest, spindleBinaryName(platform));
	await replaceSymlinkAtomically(currentTarget, currentLinkPath, platform);

	const binDirectory = join(repositoryRoot, "node_modules", ".bin");
	const binStats = await capturePromise(stat(binDirectory));
	if (!binStats.ok || !binStats.value.isDirectory()) return;
	const binLinkPath = join(binDirectory, spindleBinaryName(platform));
	await replaceSymlinkAtomically(
		relative(binDirectory, binaryPath),
		binLinkPath,
		platform
	);
}

async function pruneStaleDigests(
	cacheDirectory: string,
	activeDigest: string,
	platform: string
): Promise<Outcome<null, SpindleFetchError>> {
	const listing = await capturePromise(readdir(cacheDirectory));
	if (!listing.ok) return storageFailure(listing.error);

	const currentName = spindleCurrentLinkName(platform);
	const currentStagingPrefix = `${currentName}.`;
	const removals: Promise<void>[] = [];
	for (const entry of listing.value) {
		if (
			entry !== activeDigest &&
			entry !== currentName &&
			entry !== SPINDLE_SESSIONS_DIRECTORY_NAME &&
			!entry.startsWith(currentStagingPrefix)
		) {
			removals.push(
				rm(join(cacheDirectory, entry), {
					recursive: true,
					force: true,
				})
			);
		}
	}
	const pruned = await capturePromise(Promise.all(removals));
	return pruned.ok ? { ok: true, value: null } : storageFailure(pruned.error);
}

type BinaryInstallInput = {
	repositoryRoot: string;
	digest: string;
	binaryPath: string;
	payload: Uint8Array;
	platform: string;
};

async function installBinaryPayload({
	repositoryRoot,
	digest,
	binaryPath,
	payload,
	platform,
}: BinaryInstallInput): Promise<Outcome<string, SpindleFetchError>> {
	const stagingPath = `${binaryPath}.${randomUUID()}.part`;
	const cacheDirectory = join(repositoryRoot, SPINDLE_BINARY_CACHE_DIRECTORY);

	const prepared = await capturePromise(
		mkdir(dirname(binaryPath), { recursive: true })
			.then(() => Bun.write(stagingPath, payload))
			.then(() => chmod(stagingPath, EXECUTABLE_MODE))
			.then(() => rename(stagingPath, binaryPath))
	);
	if (!prepared.ok) {
		await capturePromise(rm(stagingPath, { force: true }));
		return storageFailure(prepared.error);
	}

	const pruned = await pruneStaleDigests(cacheDirectory, digest, platform);
	if (!pruned.ok) return pruned;
	await maintainBinarySymlinks(repositoryRoot, digest, binaryPath, platform);
	return { ok: true, value: binaryPath };
}

async function extractTarGz(
	archivePath: string,
	destination: string
): Promise<Outcome<null, SpindleFetchError>> {
	const extracted = await capturePromise(
		Promise.resolve().then(async () => {
			const tar = Bun.spawn(
				[
					"tar",
					"-xzf",
					archivePath,
					"--no-same-owner",
					"-C",
					destination,
				],
				{ stdout: "ignore", stderr: "pipe" }
			);
			const [exitCode, stderrText] = await Promise.all([
				tar.exited,
				new Response(tar.stderr).text(),
			]);
			return { exitCode, stderrText };
		})
	);
	if (!extracted.ok) {
		return {
			ok: false,
			error: {
				kind: "ExtractFailed",
				reason: describeError(extracted.error),
			},
		};
	}
	if (extracted.value.exitCode !== 0) {
		return {
			ok: false,
			error: {
				kind: "ExtractFailed",
				reason:
					extracted.value.stderrText.trim() ||
					`tar exited with status ${String(extracted.value.exitCode)}`,
			},
		};
	}
	return { ok: true, value: null };
}

const MAX_SWAP_ATTEMPTS = 4;

async function trySwapStalePluginsDirectory(
	stagingDirectory: string,
	pluginsDirectory: string,
	digest: string
): Promise<Outcome<string, unknown>> {
	const backupDirectory = `${pluginsDirectory}.${randomUUID()}.old`;
	const moved = await capturePromise(
		rename(pluginsDirectory, backupDirectory)
	);
	const hasPrevious = moved.ok;

	const swapped = await capturePromise(
		rename(stagingDirectory, pluginsDirectory)
	);
	if (swapped.ok) {
		if (hasPrevious) {
			await capturePromise(
				rm(backupDirectory, { recursive: true, force: true })
			);
		}
		return { ok: true, value: pluginsDirectory };
	}

	if (hasPrevious) {
		if (await verifyPluginsMarker(pluginsDirectory, digest)) {
			await capturePromise(
				rm(backupDirectory, { recursive: true, force: true })
			);
			return { ok: true, value: pluginsDirectory };
		}
		const restored = await capturePromise(
			rename(backupDirectory, pluginsDirectory)
		);
		if (!restored.ok) {
			await capturePromise(
				rm(backupDirectory, { recursive: true, force: true })
			);
		}
	}
	return { ok: false, error: swapped.error };
}

async function swapPluginsDirectory(
	stagingDirectory: string,
	pluginsDirectory: string,
	digest: string
): Promise<Outcome<string, SpindleFetchError>> {
	const markerWritten = await capturePromise(
		writeFile(join(stagingDirectory, SPINDLE_PLUGINS_MARKER), `${digest}\n`)
	);
	if (!markerWritten.ok) return storageFailure(markerWritten.error);

	let lastError: unknown;
	for (let attempt = 0; attempt < MAX_SWAP_ATTEMPTS; attempt += 1) {
		if (await verifyPluginsMarker(pluginsDirectory, digest)) {
			return { ok: true, value: pluginsDirectory };
		}

		// Try an atomic direct rename first so concurrent cold-cache installs
		// never displace a valid plugins directory that another worker just won.
		const direct = await capturePromise(
			rename(stagingDirectory, pluginsDirectory)
		);
		if (
			direct.ok ||
			(await verifyPluginsMarker(pluginsDirectory, digest))
		) {
			return { ok: true, value: pluginsDirectory };
		}

		const replaced = await trySwapStalePluginsDirectory(
			stagingDirectory,
			pluginsDirectory,
			digest
		);
		if (replaced.ok) {
			return replaced;
		}
		lastError = replaced.error;
	}

	if (await verifyPluginsMarker(pluginsDirectory, digest)) {
		return { ok: true, value: pluginsDirectory };
	}
	return storageFailure(lastError);
}

async function installPluginsArchive(
	repositoryRoot: string,
	digest: string,
	payload: Uint8Array
): Promise<Outcome<string, SpindleFetchError>> {
	const pluginsDirectory = cachedSpindlePluginsDirectory(repositoryRoot);
	const cacheParent = dirname(pluginsDirectory);
	const stagingDirectory = join(
		cacheParent,
		`.spindle-plugins.${randomUUID()}.tmp`
	);
	const archivePath = `${stagingDirectory}.tar.gz`;

	async function cleanupStaging(): Promise<void> {
		await Promise.all([
			capturePromise(rm(archivePath, { force: true })),
			capturePromise(
				rm(stagingDirectory, { recursive: true, force: true })
			),
		]);
	}

	const prepared = await capturePromise(
		mkdir(stagingDirectory, { recursive: true }).then(() =>
			Bun.write(archivePath, payload)
		)
	);
	if (!prepared.ok) {
		await cleanupStaging();
		return storageFailure(prepared.error);
	}

	const extracted = await extractTarGz(archivePath, stagingDirectory);
	if (!extracted.ok) {
		await cleanupStaging();
		return extracted;
	}

	const removedArchive = await capturePromise(
		rm(archivePath, { force: true })
	);
	if (!removedArchive.ok) {
		await cleanupStaging();
		return storageFailure(removedArchive.error);
	}

	const swapped = await swapPluginsDirectory(
		stagingDirectory,
		pluginsDirectory,
		digest
	);
	await cleanupStaging();
	return swapped;
}

function defaultOptions(
	overrides: Partial<SpindleFetchOptions>
): SpindleFetchOptions {
	const timeoutMs = overrides.timeoutMs ?? DEFAULT_DOWNLOAD_TIMEOUT_MS;
	return {
		fetch: (url) => fetch(url, { signal: AbortSignal.timeout(timeoutMs) }),
		platform: process.platform,
		arch: process.arch,
		pin: pinManifest,
		timeoutMs,
		...overrides,
	};
}

/** Builtins-only pinned Spindle binary installer. */
export async function downloadSpindleBinary(
	repositoryRoot: string = REPOSITORY_ROOT,
	overrides: Partial<SpindleFetchOptions> = {}
): Promise<Outcome<string, SpindleFetchError>> {
	const options = defaultOptions(overrides);
	const selected = selectSpindlePlatform(
		options.platform,
		options.arch,
		options.pin
	);
	if (!selected.ok) return selected;

	const { asset, sha256 } = selected.value;
	const binaryPath = cachedSpindleBinaryPath(
		repositoryRoot,
		sha256,
		options.platform
	);
	if (await verifyCachedFile(binaryPath, sha256)) {
		await maintainBinarySymlinks(
			repositoryRoot,
			sha256,
			binaryPath,
			options.platform
		);
		return { ok: true, value: binaryPath };
	}

	options.onStatus?.(`downloading ${asset} (${options.pin.tag})`);
	const url = releaseAssetUrl(options.pin, asset);
	const payload = await downloadVerifiedBytes(url, sha256, options.fetch);
	if (!payload.ok) return payload;

	return installBinaryPayload({
		repositoryRoot,
		digest: sha256,
		binaryPath,
		payload: payload.value,
		platform: options.platform,
	});
}

/** Builtins-only pinned Spindle plugins installer. */
export async function downloadSpindlePlugins(
	repositoryRoot: string = REPOSITORY_ROOT,
	overrides: Partial<SpindleFetchOptions> = {}
): Promise<Outcome<string, SpindleFetchError>> {
	const options = defaultOptions(overrides);
	const selected = selectSpindlePlugins(options.pin);
	if (!selected.ok) return selected;

	const { asset, sha256 } = selected.value;
	const pluginsDirectory = cachedSpindlePluginsDirectory(repositoryRoot);
	if (await verifyPluginsMarker(pluginsDirectory, sha256)) {
		return { ok: true, value: pluginsDirectory };
	}

	options.onStatus?.(`downloading ${asset} (${options.pin.tag})`);
	const url = releaseAssetUrl(options.pin, asset);
	const payload = await downloadVerifiedBytes(url, sha256, options.fetch);
	if (!payload.ok) return payload;

	return installPluginsArchive(repositoryRoot, sha256, payload.value);
}
