/**
 * Loads the native addons the build uses, and only after checking them.
 *
 * A released addon (the Solid compiler, Sass) comes from a J-Floor fork
 * release, pinned in pin.json by the archive's SHA-256, the addon binary's
 * SHA-256 and a digest of every file in the extracted distribution. A source
 * addon (the web app's Vite hooks) is built from this repository's crates;
 * it is found by a digest of its sources, so a binary built from other
 * sources is never loaded, and its bytes must match the digest recorded when
 * it was built.
 *
 * There is no fallback: a missing or mismatched addon is an error naming the
 * command that installs it. Nothing reads an environment variable.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative, sep } from "node:path";

import { err, ok, Result } from "neverthrow";

import pinFile from "../pin.json" with { type: "json" };

/** @typedef {import("./index.d.ts").Pins} Pins */
/** @typedef {import("./index.d.ts").NativeContext} NativeContext */
/** @typedef {import("./index.d.ts").ReleasePin} ReleasePin */
/** @typedef {import("./index.d.ts").ReleasePlatform} ReleasePlatform */

// `import.meta.dirname`, not `import.meta.url`: Vitest gives browser-like
// environments (jsdom) a non-file `import.meta.url`.
export const REPO_ROOT = join(import.meta.dirname, "..", "..", "..");
export const CACHE_ROOT = join(REPO_ROOT, ".cache", "native");

const runtimeRequire = createRequire(join(import.meta.dirname, "index.js"));

/** The pin.json key of this machine, such as `linux-x64`. */
export function platformKey() {
	return `${process.platform}-${process.arch}`;
}

/** This checkout, its pin.json and this machine. @type {NativeContext} */
export const DEFAULT_CONTEXT = {
	pins: pinFile,
	repositoryRoot: REPO_ROOT,
	cacheRoot: CACHE_ROOT,
	platform: platformKey(),
};

/** @param {Uint8Array} bytes */
export function sha256Hex(bytes) {
	return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Every file under `directory`, as sorted forward-slash relative paths.
 * @param {string} directory
 * @returns {string[]}
 */
function filesUnder(directory) {
	return readdirSync(directory, { recursive: true, encoding: "utf8" })
		.filter((file) => statSync(join(directory, file)).isFile())
		.map((file) => file.split(sep).join("/"))
		.toSorted();
}

/**
 * A digest of `files` (paths relative to `base`): each path, a NUL, its
 * size and a NUL, then its bytes, in order. Renaming, adding, removing or
 * changing any file changes it.
 * @param {string} base
 * @param {string[]} files
 */
export function treeDigest(base, files) {
	const hash = createHash("sha256");
	for (const file of files) {
		const bytes = readFileSync(join(base, file));
		hash.update(`${file}\0${bytes.length}\0`);
		hash.update(bytes);
	}
	return hash.digest("hex");
}

/** @param {string} directory */
export function directoryDigest(directory) {
	return treeDigest(directory, filesUnder(directory));
}

/**
 * The files a source addon is built from: git's tracked and untracked,
 * not ignored files under `sources`, so editor and build leftovers that git
 * ignores never change the digest.
 * @param {string} repositoryRoot
 * @param {string[]} sources files or directories, relative to `repositoryRoot`
 * @returns {import("neverthrow").Result<string[], string>}
 */
export function sourceFiles(repositoryRoot, sources) {
	const listed = spawnSync(
		// oxlint-disable-next-line no-os-command-from-path -- the developer's own git, as every repo script uses
		"git",
		[
			"ls-files",
			"-z",
			"--cached",
			"--others",
			"--exclude-standard",
			"--",
			...sources,
		],
		{ cwd: repositoryRoot, encoding: "utf8" }
	);
	if (listed.status !== 0) {
		return err(
			`@j-os/native: git ls-files failed in ${repositoryRoot}: ${listed.stderr}`
		);
	}
	const files = listed.stdout
		.split("\0")
		.filter((file) => file !== "" && existsSync(join(repositoryRoot, file)))
		.toSorted();
	return files.length === 0
		? err(`@j-os/native: no source files under ${sources.join(", ")}`)
		: ok(files);
}

/**
 * Why a released addon cannot be used on `platform`, and how to get it.
 * @param {string} name
 * @param {ReleasePin} entry
 * @param {string} platform
 */
export function unpinnedPlatform(name, entry, platform) {
	const pinned = Object.keys(entry.platforms).join(", ") || "none";
	return (
		`@j-os/native: ${name} has no pinned build for ${platform} (pinned: ${pinned}). ` +
		`Build it locally from ${entry.repo} at ${entry.rev} with \`${entry.build} ${platform}\`, ` +
		`add that platform's digests to packages/native/pin.json, then run ` +
		`\`bun run native:fetch --archive ${name}=<archive>\`.`
	);
}

/**
 * The pin of the released addon `name` and its row for this platform.
 * @param {string} name
 * @param {NativeContext} context
 * @returns {import("neverthrow").Result<{ entry: ReleasePin, platform: ReleasePlatform }, string>}
 */
export function releasePlatform(name, context = DEFAULT_CONTEXT) {
	const entry = context.pins.released[name];
	if (entry === undefined)
		return err(`@j-os/native: no released addon "${name}" in pin.json`);
	const platform = entry.platforms[context.platform];
	if (platform === undefined)
		return err(unpinnedPlatform(name, entry, context.platform));
	return ok({ entry, platform });
}

/**
 * Where a released addon's distribution is extracted.
 * @param {string} name
 * @param {{ sha256: string }} platform
 * @param {NativeContext} context
 */
export function releaseDirectory(name, platform, context = DEFAULT_CONTEXT) {
	return join(context.cacheRoot, name, platform.sha256);
}

/**
 * The JS entry of a released addon's distribution, once its binary and
 * every file beside it match pin.json.
 * @param {string} name
 * @param {NativeContext} context
 * @returns {import("neverthrow").Result<string, string>}
 */
export function checkedReleaseEntry(name, context = DEFAULT_CONTEXT) {
	const pinned = releasePlatform(name, context);
	if (pinned.isErr()) return err(pinned.error);
	const { entry, platform } = pinned.value;
	const directory = releaseDirectory(name, platform, context);
	const binary = join(directory, platform.binary);
	if (!existsSync(binary)) {
		return err(
			`@j-os/native: ${name} is not installed (${relative(context.repositoryRoot, directory)}). Run \`bun run native:fetch\`.`
		);
	}
	const binaryDigest = sha256Hex(readFileSync(binary));
	if (binaryDigest !== platform.binarySha256) {
		return err(
			`@j-os/native: ${binary} hashes to ${binaryDigest}, but pin.json pins ${platform.binarySha256}`
		);
	}
	const tree = directoryDigest(directory);
	if (tree !== platform.treeSha256) {
		return err(
			`@j-os/native: the files in ${directory} hash to ${tree}, but pin.json pins ${platform.treeSha256}`
		);
	}
	return ok(join(directory, entry.entry));
}

/** @type {Map<string, unknown>} */
const released = new Map();

/**
 * The module of a released addon's distribution: its JS entry, which loads
 * the checked binary beside it. Loaded with the runtime's own `require`
 * (CommonJS, or ES modules without top-level await), so a test runner's
 * module transform never sees it: Vitest gives jsdom modules a non-file
 * `import.meta.url`, which the entries need to find their binary.
 * @param {string} name
 * @returns {import("neverthrow").Result<unknown, string>}
 */
export function loadReleased(name) {
	const cached = released.get(name);
	if (cached !== undefined) return ok(cached);
	return checkedReleaseEntry(name)
		.andThen((entry) =>
			Result.fromThrowable(
				() => /** @type {unknown} */ (runtimeRequire(entry)),
				(cause) =>
					`@j-os/native: could not load ${entry}: ${String(cause)}`
			)()
		)
		.map((module) => {
			released.set(name, module);
			return module;
		});
}

/**
 * Where a source addon built from sources with digest `digest` lives.
 * @param {string} name
 * @param {string} digest
 * @param {NativeContext} context
 */
export function sourceBuildPath(name, digest, context = DEFAULT_CONTEXT) {
	return join(context.cacheRoot, name, digest, `${name}.node`);
}

/**
 * The digest of the sources a source addon is built from.
 * @param {string} name
 * @param {NativeContext} context
 * @returns {import("neverthrow").Result<string, string>}
 */
export function sourceDigest(name, context = DEFAULT_CONTEXT) {
	const entry = context.pins.source[name];
	if (entry === undefined)
		return err(`@j-os/native: no source addon "${name}" in pin.json`);
	return sourceFiles(context.repositoryRoot, entry.sources).map((files) =>
		treeDigest(context.repositoryRoot, files)
	);
}

/**
 * The binary of a source addon built from this checkout's sources, once it
 * matches the digest recorded when it was built.
 * @param {string} name
 * @param {NativeContext} context
 * @returns {import("neverthrow").Result<string, string>}
 */
export function checkedSourceBinary(name, context = DEFAULT_CONTEXT) {
	const digest = sourceDigest(name, context);
	if (digest.isErr()) return err(digest.error);
	const binary = sourceBuildPath(name, digest.value, context);
	const recordFile = `${binary}.sha256`;
	if (!existsSync(binary) || !existsSync(recordFile)) {
		return err(
			`@j-os/native: ${name} is not built from these sources (${digest.value}). Run \`bun run native:build ${name}\`.`
		);
	}
	const recorded = readFileSync(recordFile, "utf8").trim();
	const actual = sha256Hex(readFileSync(binary));
	if (actual !== recorded) {
		return err(
			`@j-os/native: ${binary} hashes to ${actual}, but it was built as ${recorded}`
		);
	}
	return ok(binary);
}

/** @type {Map<string, unknown>} */
const loadedSource = new Map();

/**
 * A source addon built from the sources in this checkout.
 * @param {string} name
 * @returns {import("neverthrow").Result<unknown, string>}
 */
export function loadSourceAddon(name) {
	const cached = loadedSource.get(name);
	if (cached !== undefined) return ok(cached);
	return checkedSourceBinary(name).andThen((binary) =>
		Result.fromThrowable(
			() => {
				const module = { exports: {} };
				process.dlopen(module, binary);
				loadedSource.set(name, module.exports);
				return module.exports;
			},
			(cause) =>
				`@j-os/native: could not load ${binary}: ${String(cause)}`
		)()
	);
}
