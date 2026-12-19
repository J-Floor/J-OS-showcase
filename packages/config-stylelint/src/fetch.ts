/**
 * Resolves the verified Gale binary for the host platform: uses the cached copy
 * under `<root>/.cache/gale/<sha256>/` when its SHA-256 matches `pin.json`,
 * otherwise downloads the pinned release asset, checks its SHA-256 before
 * placing it into the cache, and evicts stale versions. Never falls back to an
 * unverified binary or another tool.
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

import pinFile from "./pin.json";

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, "../../..");
export const STYLELINT_VERSION = pinFile.stylelintVersion;
const DOWNLOAD_TIMEOUT_MS = 120_000;

const CACHE_SUBDIR = join(".cache", "gale");
const SHA256_HEX = /^[0-9a-f]{64}$/u;
const MODE_EXECUTABLE = 0o755;

type PlatformAsset = { asset: string; sha256: string };
export type GalePin = {
	repo: string;
	tag: string;
	stylelintVersion: string;
	platforms: Record<string, PlatformAsset>;
};

type GaleFetchError =
	| { kind: "UnsupportedPlatform"; key: string }
	| { kind: "InvalidPin"; key: string; sha256: string }
	| { kind: "DownloadFailed"; url: string; detail: string }
	| { kind: "DigestMismatch"; url: string; expected: string; actual: string }
	| { kind: "FileSystem"; detail: string };

type GaleFetchDeps = {
	fetch: (url: string) => Promise<Response>;
	platform: string;
	arch: string;
	pin: GalePin;
	report?: (message: string) => void;
};

type DownloadTarget = {
	url: string;
	expectedSha: string;
	targetPath: string;
	root: string;
};

function messageOf(cause: unknown): string {
	return cause instanceof Error ? cause.message : String(cause);
}

/** Lowercase SHA-256 hex digest of `bytes`, using Node's crypto so both Bun and Vitest share it. */
export function digestSha256(bytes: Uint8Array): string {
	return createHash("sha256").update(bytes).digest("hex");
}

/** Selects the asset and pinned digest for `platform`-`arch`, rejecting unpinned digests. */
export function selectPlatformAsset(
	platform: string,
	arch: string,
	pin: GalePin
): Result<PlatformAsset, GaleFetchError> {
	const key = `${platform}-${arch}`;
	const entry = pin.platforms[key];
	if (entry === undefined) {
		return err({ kind: "UnsupportedPlatform", key });
	}
	if (!SHA256_HEX.test(entry.sha256)) {
		return err({ kind: "InvalidPin", key, sha256: entry.sha256 });
	}
	return ok(entry);
}

/** Human-readable one-line summary for CLI and test errors. */
export function formatFetchError(error: GaleFetchError): string {
	switch (error.kind) {
		case "UnsupportedPlatform":
			return `no pinned gale binary for ${error.key}`;
		case "InvalidPin":
			return `pinned sha256 for ${error.key} is not a 64-character hex digest (${error.sha256})`;
		case "DownloadFailed":
			return `failed to download ${error.url}: ${error.detail}`;
		case "DigestMismatch":
			return `sha256 mismatch for ${error.url}: expected ${error.expected}, got ${error.actual}`;
		case "FileSystem":
			return `failed to store gale binary: ${error.detail}`;
	}
}

function binaryCachePath(
	root: string,
	sha256: string,
	platform: string
): string {
	const filename = platform === "win32" ? "gale.exe" : "gale";
	return join(root, CACHE_SUBDIR, sha256, filename);
}

function verifyCached(
	path: string,
	expectedSha: string
): ResultAsync<boolean, never> {
	return ResultAsync.fromPromise(readFile(path), messageOf)
		.map((buffer) => digestSha256(buffer) === expectedSha)
		.orElse(() => okAsync(false));
}

async function storeAndPrune(
	root: string,
	sha256: string,
	targetPath: string,
	bytes: Uint8Array
): Promise<void> {
	await mkdir(dirname(targetPath), { recursive: true });
	const temporaryPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
	await writeFile(temporaryPath, bytes);
	await chmod(temporaryPath, MODE_EXECUTABLE);
	await rename(temporaryPath, targetPath);

	const cacheRoot = join(root, CACHE_SUBDIR);
	const siblings = await readdir(cacheRoot);
	await Promise.all(
		siblings
			.filter((entry) => entry !== sha256)
			.map((entry) =>
				rm(join(cacheRoot, entry), { recursive: true, force: true })
			)
	);
}

function fetchAndVerify(
	target: DownloadTarget,
	deps: GaleFetchDeps
): ResultAsync<string, GaleFetchError> {
	const { url, expectedSha, targetPath, root } = target;
	return ResultAsync.fromPromise(deps.fetch(url), (cause) => ({
		kind: "DownloadFailed" as const,
		url,
		detail: messageOf(cause),
	}))
		.andThen((response) =>
			response.ok
				? okAsync(response)
				: errAsync<Response, GaleFetchError>({
						kind: "DownloadFailed",
						url,
						detail: `HTTP ${response.status}`,
					})
		)
		.andThen((response) =>
			ResultAsync.fromPromise(response.arrayBuffer(), (cause) => ({
				kind: "DownloadFailed" as const,
				url,
				detail: messageOf(cause),
			}))
		)
		.map((buffer) => new Uint8Array(buffer))
		.andThen((bytes) => {
			const actual = digestSha256(bytes);
			if (actual !== expectedSha) {
				return errAsync<Uint8Array, GaleFetchError>({
					kind: "DigestMismatch",
					url,
					expected: expectedSha,
					actual,
				});
			}
			return okAsync(bytes);
		})
		.andThen((bytes) =>
			ResultAsync.fromPromise(
				storeAndPrune(root, expectedSha, targetPath, bytes),
				(cause) => ({
					kind: "FileSystem" as const,
					detail: messageOf(cause),
				})
			).map(() => targetPath)
		);
}

/** Returns the verified local path to the pinned Gale binary for `root`. */
export function ensureGaleBinary(
	root: string = ROOT,
	overrides: Partial<GaleFetchDeps> = {}
): ResultAsync<string, GaleFetchError> {
	const deps: GaleFetchDeps = {
		fetch: (url) =>
			fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) }),
		platform: process.platform,
		arch: process.arch,
		pin: pinFile,
		...overrides,
	};

	return selectPlatformAsset(deps.platform, deps.arch, deps.pin).asyncAndThen(
		({ asset, sha256 }) => {
			const targetPath = binaryCachePath(root, sha256, deps.platform);
			const url = `https://github.com/${deps.pin.repo}/releases/download/${deps.pin.tag}/${asset}`;
			return verifyCached(targetPath, sha256).andThen((valid) => {
				if (valid) return okAsync(targetPath);
				deps.report?.(`downloading ${asset} (${deps.pin.tag})`);
				return fetchAndVerify(
					{ url, expectedSha: sha256, targetPath, root },
					deps
				);
			});
		}
	);
}
