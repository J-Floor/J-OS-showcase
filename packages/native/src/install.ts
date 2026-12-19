/**
 * Installs one released addon's archive: checked against the pinned archive
 * SHA-256, extracted, checked again (binary and file-tree digests), then
 * moved to where `checkedReleaseEntry` finds it. Nothing is installed on
 * any mismatch. A folder that is already there is kept only when
 * `checkedReleaseEntry` accepts it; a damaged one is replaced.
 */
import { randomUUID } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { err, ok, Result } from "neverthrow";

import {
	checkedReleaseEntry,
	directoryDigest,
	type NativeContext,
	type ReleasePlatform,
	releaseDirectory,
	releasePlatform,
	sha256Hex,
} from "./index.js";

/** What `installArchive` did: installed it, or found it installed. */
export type Installed = "installed" | "already installed";

function extract(archive: string, into: string): Result<string, string> {
	const tar = Bun.spawnSync(["tar", "-xzf", archive, "-C", into]);
	if (tar.exitCode !== 0) return err(tar.stderr.toString());
	const [top, ...rest] = readdirSync(into);
	if (top === undefined || rest.length > 0) {
		return err("the archive must hold exactly one top-level directory");
	}
	return ok(join(into, top));
}

type UnpackOptions = {
	work: string;
	name: string;
	bytes: Uint8Array;
	platform: ReleasePlatform;
};

/** Extracts the archive in `work` and checks it. Nothing is moved into place here. */
function unpackInto({
	work,
	name,
	bytes,
	platform,
}: UnpackOptions): Result<{ extracted: string }, string> {
	const archive = join(work, platform.asset);
	writeFileSync(archive, bytes);
	const extractDirectory = join(work, "extract");
	mkdirSync(extractDirectory);
	const extracted = extract(archive, extractDirectory);
	if (extracted.isErr()) {
		return err(
			`${name}: could not extract ${platform.asset}: ${extracted.error}`
		);
	}
	const binary = join(extracted.value, platform.binary);
	if (!existsSync(binary)) {
		return err(`${name}: ${platform.asset} has no ${platform.binary}`);
	}
	const binaryDigest = sha256Hex(readFileSync(binary));
	if (binaryDigest !== platform.binarySha256) {
		return err(
			`${name}: ${platform.binary} hashes to ${binaryDigest}, but pin.json pins ${platform.binarySha256}`
		);
	}
	const tree = directoryDigest(extracted.value);
	if (tree !== platform.treeSha256) {
		return err(
			`${name}: the extracted files hash to ${tree}, but pin.json pins ${platform.treeSha256}`
		);
	}
	return ok({ extracted: extracted.value });
}

const SWAP_ATTEMPTS = 3;

/**
 * Renames `from` to `to`. A missing `from` is not an error: another install
 * may have moved it a moment ago.
 */
function renameIfPresent(from: string, to: string): Result<boolean, string> {
	const renamed = Result.fromThrowable(
		() => {
			renameSync(from, to);
		},
		(cause) => cause as NodeJS.ErrnoException
	)();
	if (renamed.isOk()) return ok(true);
	if (renamed.error.code === "ENOENT") return ok(false);
	return err(`could not move ${from} to ${to}: ${String(renamed.error)}`);
}

/**
 * Puts the checked folder `extracted` at `target`, in place of whatever is
 * there: the old folder is renamed aside, the new one renamed in, the old one
 * removed. When another install placed a folder first, the attempt is
 * repeated, and an install that finds a good folder in place is done.
 */
function swapIn(
	extracted: string,
	target: string,
	name: string,
	context: NativeContext
): Result<void, string> {
	mkdirSync(dirname(target), { recursive: true });
	for (let attempt = 0; attempt < SWAP_ATTEMPTS; attempt++) {
		const aside = `${target}.${randomUUID()}.old`;
		const moved = renameIfPresent(target, aside);
		if (moved.isErr()) return err(moved.error);
		const placed = Result.fromThrowable(
			() => {
				renameSync(extracted, target);
			},
			(cause) => String(cause)
		)();
		if (placed.isOk()) {
			rmSync(aside, { recursive: true, force: true });
			return ok(undefined);
		}
		rmSync(aside, { recursive: true, force: true });
		const present = checkedReleaseEntry(name, context);
		if (present.isOk()) return ok(undefined);
	}
	return err(`could not put the installed folder at ${target}`);
}

/** Checks `bytes` against the pin of `name` and installs them. */
export function installArchive(
	name: string,
	bytes: Uint8Array,
	context: NativeContext
): Result<Installed, string> {
	const pinned = releasePlatform(name, context);
	if (pinned.isErr()) return err(pinned.error);
	const { platform } = pinned.value;
	const target = releaseDirectory(name, platform, context);
	const present = checkedReleaseEntry(name, context);
	if (present.isOk()) return ok("already installed");
	const archiveDigest = sha256Hex(bytes);
	if (archiveDigest !== platform.sha256) {
		return err(
			`${name}: the archive hashes to ${archiveDigest}, but pin.json pins ${platform.sha256}`
		);
	}
	mkdirSync(context.cacheRoot, { recursive: true });
	const work = mkdtempSync(join(context.cacheRoot, `.${name}-`));
	const unpacked = unpackInto({ work, name, bytes, platform });
	if (unpacked.isErr()) {
		rmSync(work, { recursive: true, force: true });
		return err(unpacked.error);
	}
	const swapped = swapIn(unpacked.value.extracted, target, name, context);
	rmSync(work, { recursive: true, force: true });
	if (swapped.isErr()) return err(`${name}: ${swapped.error}`);
	return ok("installed");
}
