/**
 * Resolves the verified turbo-test binary for the host platform: uses the
 * cached copy under `<root>/.cache/turbo-test/<sha256>/` when its SHA-256
 * matches `pin.json`, otherwise downloads the pinned release asset, verifies
 * its SHA-256 before placing it in the cache, and evicts stale versions.
 * Never falls back to an unverified binary or another test runner.
 */
import { createHash } from "node:crypto";
import {
	chmod,
	mkdir,
	readdir,
	readFile,
	rename,
	rm,
	writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
	err,
	errAsync,
	ok,
	okAsync,
	type Result,
	ResultAsync,
} from "neverthrow";

import pinManifest from "./pin.json";

const MODULE_DIRECTORY = dirname(fileURLToPath(import.meta.url));
export const REPOSITORY_ROOT = resolve(MODULE_DIRECTORY, "../../..");

const CACHE_RELATIVE_PATH = join(".cache", "turbo-test");
const HEX_SHA256 = /^[0-9a-f]{64}$/u;
const EXECUTABLE_MODE = 0o755;

export type PlatformBinary = {
	asset: string;
	sha256: string;
};

export type RunnerPin = {
	repo: string;
	tag: string;
	platforms: Record<string, PlatformBinary>;
};

export type RunnerFetchError =
	| { kind: "UnsupportedPlatform"; platformKey: string }
	| { kind: "InvalidDigest"; platformKey: string; digest: string }
	| { kind: "DownloadFailed"; url: string; reason: string }
	| { kind: "DigestMismatch"; url: string; expected: string; actual: string }
	| { kind: "StorageFailed"; reason: string };

export type RunnerFetchOptions = {
	fetch: (url: string) => Promise<Response>;
	platform: string;
	arch: string;
	pin: RunnerPin;
	onStatus?: (message: string) => void;
};

function describeError(cause: unknown): string {
	return cause instanceof Error ? cause.message : String(cause);
}

/** Lowercase SHA-256 hex digest of `payload`. */
export function sha256Hex(payload: Uint8Array): string {
	return createHash("sha256").update(payload).digest("hex");
}

/** Selects the pinned asset entry for `platform`-`arch`, rejecting malformed digests. */
export function resolvePlatformBinary(
	platform: string,
	arch: string,
	pin: RunnerPin
): Result<PlatformBinary, RunnerFetchError> {
	const platformKey = `${platform}-${arch}`;
	const entry = pin.platforms[platformKey];
	if (entry === undefined) {
		return err({ kind: "UnsupportedPlatform", platformKey });
	}
	if (!HEX_SHA256.test(entry.sha256)) {
		return err({
			kind: "InvalidDigest",
			platformKey,
			digest: entry.sha256,
		});
	}
	return ok(entry);
}

/** Human-readable error message for runner resolution failures. */
export function describeFetchError(error: RunnerFetchError): string {
	switch (error.kind) {
		case "UnsupportedPlatform":
			return `no pinned turbo-test binary for ${error.platformKey}`;
		case "InvalidDigest":
			return `pinned sha256 for ${error.platformKey} is invalid (${error.digest})`;
		case "DownloadFailed":
			return `failed to download ${error.url}: ${error.reason}`;
		case "DigestMismatch":
			return `sha256 mismatch for ${error.url}: expected ${error.expected}, got ${error.actual}`;
		case "StorageFailed":
			return `failed to cache turbo-test binary: ${error.reason}`;
	}
}

export function cachedBinaryPath(
	root: string,
	sha256: string,
	platform: string
): string {
	const binaryName = platform === "win32" ? "turbo-test.exe" : "turbo-test";
	return join(root, CACHE_RELATIVE_PATH, sha256, binaryName);
}

function verifyCachedBinary(
	binaryPath: string,
	expectedDigest: string
): ResultAsync<boolean, never> {
	return ResultAsync.fromPromise(readFile(binaryPath), describeError)
		.map((content) => sha256Hex(content) === expectedDigest)
		.orElse(() => okAsync(false));
}

async function writeAndPruneCache(
	root: string,
	digest: string,
	binaryPath: string,
	payload: Uint8Array
): Promise<void> {
	await mkdir(dirname(binaryPath), { recursive: true });
	const stagingPath = `${binaryPath}.${process.pid}.${Date.now()}.part`;
	await writeFile(stagingPath, payload);
	await chmod(stagingPath, EXECUTABLE_MODE);
	await rename(stagingPath, binaryPath);

	const cacheDirectory = join(root, CACHE_RELATIVE_PATH);
	const existing = await readdir(cacheDirectory);
	const stale = existing.filter((entry) => entry !== digest);
	await Promise.all(
		stale.map((entry) =>
			rm(join(cacheDirectory, entry), { recursive: true, force: true })
		)
	);
}

function downloadVerifiedBinary(request: {
	url: string;
	expectedDigest: string;
	binaryPath: string;
	root: string;
	fetchImpl: (url: string) => Promise<Response>;
}): ResultAsync<string, RunnerFetchError> {
	const { url, expectedDigest, binaryPath, root, fetchImpl } = request;
	return ResultAsync.fromPromise(fetchImpl(url), (cause) => ({
		kind: "DownloadFailed" as const,
		url,
		reason: describeError(cause),
	}))
		.andThen((response) =>
			response.ok
				? okAsync(response)
				: errAsync<Response, RunnerFetchError>({
						kind: "DownloadFailed",
						url,
						reason: `HTTP ${response.status}`,
					})
		)
		.andThen((response) =>
			ResultAsync.fromPromise(response.arrayBuffer(), (cause) => ({
				kind: "DownloadFailed" as const,
				url,
				reason: describeError(cause),
			}))
		)
		.map((buffer) => new Uint8Array(buffer))
		.andThen((payload) => {
			const actual = sha256Hex(payload);
			if (actual !== expectedDigest) {
				return errAsync<Uint8Array, RunnerFetchError>({
					kind: "DigestMismatch",
					url,
					expected: expectedDigest,
					actual,
				});
			}
			return okAsync(payload);
		})
		.andThen((payload) =>
			ResultAsync.fromPromise(
				writeAndPruneCache(root, expectedDigest, binaryPath, payload),
				(cause) => ({
					kind: "StorageFailed" as const,
					reason: describeError(cause),
				})
			).map(() => binaryPath)
		);
}

/** Returns the verified local path to the pinned turbo-test binary. */
export function ensureTurboTestBinary(
	root: string = REPOSITORY_ROOT,
	overrides: Partial<RunnerFetchOptions> = {}
): ResultAsync<string, RunnerFetchError> {
	const options: RunnerFetchOptions = {
		fetch: (url) => fetch(url),
		platform: process.platform,
		arch: process.arch,
		pin: pinManifest,
		...overrides,
	};

	return resolvePlatformBinary(
		options.platform,
		options.arch,
		options.pin
	).asyncAndThen(({ asset, sha256 }) => {
		const binaryPath = cachedBinaryPath(root, sha256, options.platform);
		const url = `https://github.com/${options.pin.repo}/releases/download/${options.pin.tag}/${asset}`;
		return verifyCachedBinary(binaryPath, sha256).andThen((isCached) => {
			if (isCached) return okAsync(binaryPath);
			options.onStatus?.(`downloading ${asset} (${options.pin.tag})`);
			return downloadVerifiedBinary({
				url,
				expectedDigest: sha256,
				binaryPath,
				root,
				fetchImpl: options.fetch,
			});
		});
	});
}
