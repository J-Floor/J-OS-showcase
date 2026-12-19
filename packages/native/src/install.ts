/**
 * Installs one released addon's archive: checked against the pinned archive
 * SHA-256, extracted, checked again (binary and file-tree digests), then
 * moved to where `checkedReleaseEntry` finds it. Nothing is installed on
 * any mismatch.
 */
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

import { err, ok, type Result } from "neverthrow";

import {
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
	target: string;
};

/** Extracts the archive in `work`, checks it and moves it to `target`. */
function unpackInto({
	work,
	name,
	bytes,
	platform,
	target,
}: UnpackOptions): Result<Installed, string> {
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
	mkdirSync(dirname(target), { recursive: true });
	renameSync(extracted.value, target);
	return ok("installed");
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
	if (existsSync(join(target, platform.binary)))
		return ok("already installed");
	const archiveDigest = sha256Hex(bytes);
	if (archiveDigest !== platform.sha256) {
		return err(
			`${name}: the archive hashes to ${archiveDigest}, but pin.json pins ${platform.sha256}`
		);
	}
	mkdirSync(context.cacheRoot, { recursive: true });
	const work = mkdtempSync(join(context.cacheRoot, `.${name}-`));
	const result = unpackInto({ work, name, bytes, platform, target });
	rmSync(work, { recursive: true, force: true });
	return result;
}
