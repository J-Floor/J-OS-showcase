/**
 * Gets a pinned binary of the J-Floor tsrs release (the `tsrs` compiler or the
 * `tsrs-lint` runner): a cached copy when its hash matches, else a fresh
 * download from the pinned GitHub release. A download is written to its final
 * path only after its hash matches the pin, and the cache keeps no other
 * pinned version of that tool once a new one is verified.
 */
import { chmod, mkdir, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";

import {
	err,
	errAsync,
	ok,
	okAsync,
	type Result,
	ResultAsync,
} from "neverthrow";

import { toError } from "./errors.ts";
import pinFile from "./pin.json";

const CACHE_DIRECTORY = ".cache";
const DOWNLOAD_TIMEOUT_MS = 120_000;
const WINDOWS = "win32";
const WINDOWS_SUFFIX = ".exe";

/** The binaries the release ships: the compiler and the lint runner. */
export type Tool = "tsrs" | "tsrs-lint";
const EXECUTABLE = 0o755;
const SHA_ENCODING = "hex";
const HASH_ALGORITHM = "sha256";

/** One platform's release asset and its pinned hash. */
type PlatformPin = { asset: string; sha256: string };

/** The pinned release: which repo and tag, the TypeScript version its
 *  binaries check as, and each tool's asset and hash per platform. */
export type Pin = {
	repo: string;
	tag: string;
	typescript: string;
	tools: Record<Tool, Record<string, PlatformPin>>;
};

/** Why the binary could not be fetched. Each kind names what went wrong. */
type FetchError =
	| { kind: "UnsupportedPlatform"; tool: Tool; key: string }
	| { kind: "Network"; url: string; message: string }
	| { kind: "HttpStatus"; url: string; status: number }
	| { kind: "ShaMismatch"; url: string; expected: string; actual: string }
	| { kind: "Io"; tool: Tool; message: string };

/** What a platform needs: its release asset name and its pinned hash. */
type Target = { asset: string; sha: string };

/** Seams the tests replace: the network, the host platform and the pin. */
type FetchDeps = {
	tool: Tool;
	fetch: (url: string) => Promise<Response>;
	platform: string;
	arch: string;
	pin: Pin;
	report?: (line: string) => void;
};

/** The asset and pinned hash of `tool` for a platform, or why there is none. */
export function resolveTarget(
	tool: Tool,
	platform: string,
	arch: string,
	pin: Pin
): Result<Target, FetchError> {
	const key = `${platform}-${arch}`;
	const entry = pin.tools[tool][key];
	return entry === undefined
		? err({ kind: "UnsupportedPlatform", tool, key })
		: ok({ asset: entry.asset, sha: entry.sha256 });
}

/** The lowercase hex SHA-256 of `bytes`. */
export function sha256Hex(bytes: Uint8Array): string {
	return new Bun.CryptoHasher(HASH_ALGORITHM)
		.update(bytes)
		.digest(SHA_ENCODING);
}

/** Ok when `bytes` hash to `expected`; otherwise a mismatch naming both hashes. */
export function checkSha(
	bytes: Uint8Array,
	expected: string,
	url: string
): Result<void, FetchError> {
	const actual = sha256Hex(bytes);
	return actual === expected
		? ok()
		: err({ kind: "ShaMismatch", url, expected, actual });
}

/** The one-line message for a failure, for the tool's error output. */
export function describeFetchError(error: FetchError): string {
	switch (error.kind) {
		case "UnsupportedPlatform":
			return `no pinned ${error.tool} binary for ${error.key}`;
		case "Network":
			return `could not download ${error.url}: ${error.message}`;
		case "HttpStatus":
			return `download of ${error.url} failed with HTTP ${error.status}`;
		case "ShaMismatch":
			return `hash mismatch for ${error.url}: expected ${error.expected}, got ${error.actual}`;
		case "Io":
			return `could not write the ${error.tool} binary: ${error.message}`;
	}
}

/** Where a tool's cached versions live under `root`. */
function cacheRootOf(root: string, tool: Tool): string {
	return join(root, CACHE_DIRECTORY, tool);
}

/** Where the verified binary for `sha` lives under `root`; Windows runs only `.exe` files. */
function cachePath(
	root: string,
	tool: Tool,
	sha: string,
	platform: string
): string {
	const name = platform === WINDOWS ? `${tool}${WINDOWS_SUFFIX}` : tool;
	return join(cacheRootOf(root, tool), sha, name);
}

/** The cached file is used only when it still hashes to the pinned value. */
function cachedMatches(path: string, sha: string): ResultAsync<boolean, never> {
	return ResultAsync.fromPromise(Bun.file(path).bytes(), toError)
		.map((bytes) => sha256Hex(bytes) === sha)
		.orElse(() => okAsync(false));
}

function ioError(tool: Tool, cause: Error): FetchError {
	return { kind: "Io", tool, message: cause.message };
}

function networkError(url: string, cause: Error): FetchError {
	return { kind: "Network", url, message: cause.message };
}

/** Deletes every cached directory of the tool but the verified one for `sha`. */
async function removeOtherVersions(
	cacheRoot: string,
	sha: string
): Promise<void> {
	const entries = await readdir(cacheRoot);
	await Promise.all(
		entries
			.filter((entry) => entry !== sha)
			.map((entry) =>
				rm(join(cacheRoot, entry), { recursive: true, force: true })
			)
	);
}

/** Where one download goes: its URL, the hash it must match, its cache path,
 *  and the tool's cache folder. */
type Download = { url: string; sha: string; path: string; cacheRoot: string };

/** Downloads, verifies, moves the binary into its cache path, then drops the other cached versions. */
function download(
	{ url, sha, path, cacheRoot }: Download,
	deps: FetchDeps
): ResultAsync<void, FetchError> {
	return ResultAsync.fromPromise(deps.fetch(url), toError)
		.mapErr((cause) => networkError(url, cause))
		.andThen((response) =>
			response.ok
				? okAsync(response)
				: errAsync<Response, FetchError>({
						kind: "HttpStatus",
						url,
						status: response.status,
					})
		)
		.andThen((response) =>
			ResultAsync.fromPromise(response.arrayBuffer(), toError).mapErr(
				(cause) => networkError(url, cause)
			)
		)
		.map((buffer) => new Uint8Array(buffer))
		.andThen((bytes) => checkSha(bytes, sha, url).map(() => bytes))
		.andThen((bytes) => writeAtomically(bytes, path, deps.tool))
		.andThen(() =>
			ResultAsync.fromPromise(
				removeOtherVersions(cacheRoot, sha),
				toError
			).mapErr((cause) => ioError(deps.tool, cause))
		);
}

/** Writes through a temporary sibling, then renames it into place. */
function writeAtomically(
	bytes: Uint8Array,
	path: string,
	tool: Tool
): ResultAsync<void, FetchError> {
	const temporary = `${path}.${process.pid}.tmp`;
	function toIo(cause: Error): FetchError {
		return ioError(tool, cause);
	}
	return ResultAsync.fromPromise(
		mkdir(join(path, ".."), { recursive: true }),
		toError
	)
		.mapErr(toIo)
		.andThen(() =>
			ResultAsync.fromPromise(
				Bun.write(temporary, bytes),
				toError
			).mapErr(toIo)
		)
		.andThen(() =>
			ResultAsync.fromPromise(
				chmod(temporary, EXECUTABLE),
				toError
			).mapErr(toIo)
		)
		.andThen(() =>
			ResultAsync.fromPromise(rename(temporary, path), toError).mapErr(
				toIo
			)
		);
}

/** The path of a verified binary of the tool, downloaded only when not cached. */
export function fetchBinary(
	root: string,
	tool: Tool,
	overrides: Partial<Omit<FetchDeps, "tool">> = {}
): ResultAsync<string, FetchError> {
	const deps: FetchDeps = { ...defaultDeps(tool), ...overrides };
	return resolveTarget(tool, deps.platform, deps.arch, deps.pin).asyncAndThen(
		({ asset, sha }) => {
			const path = cachePath(root, tool, sha, deps.platform);
			const cacheRoot = cacheRootOf(root, tool);
			const url = `https://github.com/${deps.pin.repo}/releases/download/${deps.pin.tag}/${asset}`;
			return cachedMatches(path, sha).andThen((valid) => {
				if (valid) return okAsync(path);
				deps.report?.(`downloading ${asset} (${deps.pin.tag})`);
				return download({ url, sha, path, cacheRoot }, deps).map(
					() => path
				);
			});
		}
	);
}

function defaultDeps(tool: Tool): FetchDeps {
	return {
		tool,
		fetch: (url) =>
			fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) }),
		platform: process.platform,
		arch: process.arch,
		pin: pinFile,
	};
}
