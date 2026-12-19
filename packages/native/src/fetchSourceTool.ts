/**
 * Gets a source tool's prebuilt binary (or addon) from the release pinned in
 * pin.json, so a machine needs no Rust to run it. The download is written to
 * a partial file of its own, checked against the pinned SHA-256, then renamed
 * into `pinnedBuildPath`. No `.sha256` record is written: `checkedSourceBinary`
 * checks the pinned file against pin.json every time it is used.
 *
 * Nothing is downloaded when the sources differ from the pin, when the tool
 * has no pinned release or no row for this platform, or when a file that
 * `checkedSourceBinary` accepts is already in place. This function never
 * rejects: every failure, cleanup included, is an Err.
 */
import { randomUUID } from "node:crypto";
import {
	chmod,
	mkdir,
	readFile,
	rename,
	rm,
	writeFile,
} from "node:fs/promises";
import { dirname } from "node:path";

import { err, ok, type Result, ResultAsync } from "neverthrow";

import {
	downloadAsset,
	type FetchFunction,
	releaseAssetUrl,
} from "./download.ts";

import {
	checkedSourceBinary,
	EXECUTABLE_MODE,
	isWindows,
	type NativeContext,
	type PinGap,
	pinnedBuildPath,
	pinnedBuildRow,
	sha256Hex,
	sourceDigest,
} from "./index.js";

/**
 * What `fetchSourceTool` did: nothing was needed, a build was downloaded, or
 * no build was fetched and `skipped` says why.
 */
export type Fetched = "already installed" | "installed" | { skipped: PinGap };

export type FetchDeps = {
	context: NativeContext;
	fetch: FetchFunction;
};

const PARTIAL_SUFFIX = ".part";

/** Downloads and checks the pinned build of source tool `name` for this platform, unless one is already in place. */
export function fetchSourceTool(
	name: string,
	deps: FetchDeps
): ResultAsync<Fetched, string> {
	return new ResultAsync(
		download(name, deps).catch((cause: unknown): Result<Fetched, string> =>
			err(`${name}: ${String(cause)}`)
		)
	);
}

async function download(
	name: string,
	{ context, fetch }: FetchDeps
): Promise<Result<Fetched, string>> {
	const digest = sourceDigest(name, context);
	if (digest.isErr()) return err(digest.error);
	const built = checkedSourceBinary(name, context);
	if (built.isOk()) return ok("already installed");
	const row = pinnedBuildRow(name, digest.value, context);
	if (row.isErr()) return ok({ skipped: row.error });

	const bytes = await downloadAsset(row.value, fetch);
	if (bytes.isErr()) return err(`${name}: ${bytes.error}`);
	const actual = sha256Hex(bytes.value);
	if (actual !== row.value.sha256) {
		return err(
			`${name}: ${releaseAssetUrl(row.value)} hashes to ${actual}, but pin.json pins ${row.value.sha256}`
		);
	}
	const final = pinnedBuildPath(name, digest.value, context);
	return installPinned(final, bytes.value, row.value.sha256, context);
}

/**
 * Writes the checked bytes to a partial file of this call, then renames it
 * to `final`. If the rename fails but `final` already holds the pinned bytes
 * (a concurrent install won), that counts as installed.
 */
async function installPinned(
	final: string,
	bytes: Uint8Array,
	expected: string,
	context: NativeContext
): Promise<Result<Fetched, string>> {
	const partial = `${final}.${randomUUID()}${PARTIAL_SUFFIX}`;
	const written = await ResultAsync.fromPromise(
		writePartial(partial, bytes, final, context),
		(cause) => `could not write ${final}: ${String(cause)}`
	);
	if (written.isErr()) return abandon(partial, written.error);

	const renamed = await ResultAsync.fromPromise(
		rename(partial, final),
		(cause) => `could not move ${partial} to ${final}: ${String(cause)}`
	);
	if (renamed.isOk()) return ok("installed");
	const isMatch = await fileHashesTo(final, expected);
	const removed = await removePartial(partial);
	if (removed.isErr()) return err(removed.error);
	return isMatch ? ok("installed") : err(renamed.error);
}

async function writePartial(
	partial: string,
	bytes: Uint8Array,
	final: string,
	context: NativeContext
): Promise<void> {
	await mkdir(dirname(final), { recursive: true });
	await writeFile(partial, bytes, { flag: "wx" });
	if (!isWindows(context.platform)) {
		await chmod(partial, EXECUTABLE_MODE);
	}
}

/** Removes only this call's partial file. */
async function removePartial(partial: string): Promise<Result<void, string>> {
	return ResultAsync.fromPromise(
		rm(partial, { force: true }),
		(cause) => `could not remove ${partial}: ${String(cause)}`
	);
}

/** Fails with `message`, after removing this call's partial file. */
async function abandon(
	partial: string,
	message: string
): Promise<Result<Fetched, string>> {
	const removed = await removePartial(partial);
	return err(removed.isErr() ? `${message}; ${removed.error}` : message);
}

async function fileHashesTo(path: string, expected: string): Promise<boolean> {
	const bytes = await ResultAsync.fromPromise(readFile(path), String);
	return bytes.isOk() && sha256Hex(bytes.value) === expected;
}
