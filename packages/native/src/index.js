/**
 * Loads the native addons the build uses, and only after checking them, and
 * finds the binary of every source tool.
 *
 * A released addon (the Solid compiler, Sass) comes from a J-Floor fork
 * release, pinned in pin.json by the archive's SHA-256, the addon binary's
 * SHA-256 and a digest of every file in the extracted distribution. The leak
 * scanner (leakproof) is a program pinned the same way.
 *
 * A source tool is built from this repository's crates: the Vite hooks addon
 * and the Rust binaries (jos-quality, jos-coverage). It is found by a digest
 * of its sources, so a build of other sources is never used. Its build is
 * either the prebuilt file of the pinned release, downloaded by `native:fetch`
 * or at install and checked against the pinned SHA-256 each time it is used,
 * or a local build (`native:build`) checked against its own recorded SHA-256.
 *
 * There is no fallback: a missing or mismatched file is an error naming the
 * command that fixes it. Nothing reads an environment variable.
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
/** @typedef {import("./index.d.ts").SourcePin} SourcePin */
/** @typedef {import("./index.d.ts").PinnedBuild} PinnedBuild */
/** @typedef {import("./index.d.ts").PinGap} PinGap */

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
	pins: /** @type {Pins} */ (pinFile),
	repositoryRoot: REPO_ROOT,
	cacheRoot: CACHE_ROOT,
	platform: platformKey(),
};

/** The mode of a file a tool runs from: readable and executable. */
export const EXECUTABLE_MODE = 0o755;

/**
 * Whether `platform` (a pin.json key such as `win32-x64`) is Windows.
 * @param {string} platform
 */
export function isWindows(platform) {
	return platform.startsWith("win32-");
}

/**
 * The suffix of a source tool's build and of its published asset: `.node`
 * for an addon, `.exe` for a Windows binary, nothing for any other binary.
 * @param {"addon" | "binary" | undefined} kind
 * @param {string} platform
 */
export function buildSuffix(kind, platform) {
	if (kind !== "binary") return ".node";
	return isWindows(platform) ? ".exe" : "";
}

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
 * The files a source tool is built from: git's tracked and untracked,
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

/**
 * The binary of a released tool that is a program, not an addon, once it and
 * every file beside it match pin.json.
 * @param {string} name
 * @param {NativeContext} context
 * @returns {import("neverthrow").Result<string, string>}
 */
export function checkedReleaseBinary(name, context = DEFAULT_CONTEXT) {
	return checkedReleaseEntry(name, context)
		.andThen(() => releasePlatform(name, context))
		.map(({ platform }) =>
			join(releaseDirectory(name, platform, context), platform.binary)
		);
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

export const DOWNLOAD_TIMEOUT_MS = 120_000;

/**
 * The rebuild instruction shared by the messages about a source tool.
 * @param {string} name
 */
function rebuildHint(name) {
	return `run 'bun run native:build ${name}' (requires Rust), or push: CI builds and pins it.`;
}

/**
 * The pinned release was made from other sources than these.
 * @param {string} name
 */
export function sourcesChangedMessage(name) {
	return `${name} sources changed since pinned release; ${rebuildHint(name)}`;
}

/**
 * The tool has no pinned release yet.
 * @param {string} name
 */
export function noReleaseMessage(name) {
	return `${name} has no pinned release yet; ${rebuildHint(name)}`;
}

/**
 * The pinned release has no build for `platform`. CI builds only its fixed
 * platforms, so the message names only the local build.
 * @param {string} name
 * @param {string} platform
 */
export function noPlatformBuildMessage(name, platform) {
	return `${name} has no pinned build for ${platform}; run 'bun run native:build ${name}' (requires Rust)`;
}

/**
 * The pinned build of these sources is not downloaded yet.
 * @param {string} name
 */
export function notInstalledMessage(name) {
	return `${name} is not installed; run 'bun run native:fetch'`;
}

/**
 * The pin.json entry of source tool `name`.
 * @param {string} name
 * @param {NativeContext} context
 * @returns {import("neverthrow").Result<SourcePin, string>}
 */
export function sourceEntry(name, context = DEFAULT_CONTEXT) {
	const entry = context.pins.source[name];
	if (entry === undefined) {
		return err(`@j-os/native: no source tool "${name}" in pin.json`);
	}
	return ok(entry);
}

/**
 * The file name of a source tool's build: `<name>.node` for an addon, `<name>`
 * (`<name>.exe` on Windows) for a binary.
 * @param {string} name
 * @param {NativeContext} context
 */
function buildFileName(name, context) {
	const kind = context.pins.source[name]?.kind;
	return `${name}${buildSuffix(kind, context.platform)}`;
}

/**
 * Where a local build of a source tool lives, from sources with digest
 * `digest`. Written by build.ts, with its `.sha256` record beside it.
 * @param {string} name
 * @param {string} digest
 * @param {NativeContext} context
 */
export function sourceBuildPath(name, digest, context = DEFAULT_CONTEXT) {
	return join(context.cacheRoot, name, digest, buildFileName(name, context));
}

/**
 * Where a download of the pinned release of a source tool lives. No record
 * is written beside it: it is always checked against pin.json.
 * @param {string} name
 * @param {string} digest
 * @param {NativeContext} context
 */
export function pinnedBuildPath(name, digest, context = DEFAULT_CONTEXT) {
	return join(
		context.cacheRoot,
		name,
		digest,
		"pinned",
		buildFileName(name, context)
	);
}

/**
 * The bytes of a file, or why it cannot be read (missing, or a directory).
 * @param {string} path
 */
function readBytes(path) {
	return Result.fromThrowable(
		() => readFileSync(path),
		(cause) => String(cause)
	)();
}

/**
 * Whether a file exists and its bytes hash to `expected`.
 * @param {string} path
 * @param {string} expected
 */
function hashesTo(path, expected) {
	const bytes = readBytes(path);
	return bytes.isOk() && sha256Hex(bytes.value) === expected;
}

/**
 * The local build of a source tool, once its bytes match its record.
 * @param {string} name
 * @param {string} digest
 * @param {NativeContext} context
 * @returns {import("neverthrow").Result<string, { kind: "missing" } | { kind: "mismatch"; message: string }>}
 */
function localBuild(name, digest, context) {
	const binary = sourceBuildPath(name, digest, context);
	const record = readBytes(`${binary}.sha256`);
	const bytes = readBytes(binary);
	if (record.isErr() || bytes.isErr()) return err({ kind: "missing" });
	const recorded = record.value.toString("utf8").trim();
	const actual = sha256Hex(bytes.value);
	if (actual !== recorded) {
		return err({
			kind: "mismatch",
			message: `${binary} hashes to ${actual}, but it was built as ${recorded}; run 'bun run native:build ${name}'`,
		});
	}
	return ok(binary);
}

/**
 * The digest of the sources a source tool is built from.
 * @param {string} name
 * @param {NativeContext} context
 * @returns {import("neverthrow").Result<string, string>}
 */
export function sourceDigest(name, context = DEFAULT_CONTEXT) {
	const entry = sourceEntry(name, context);
	if (entry.isErr()) return err(entry.error);
	return sourceFiles(context.repositoryRoot, entry.value.sources).map(
		(files) => treeDigest(context.repositoryRoot, files)
	);
}

/**
 * The pinned release's build for this platform, when the release was made
 * from these sources: its repo, its tag and this platform's row. Otherwise
 * the gap, with its message (naming the command that fixes it). A `platform`
 * gap cannot be fixed by a retry: CI builds only its fixed platforms.
 * @param {string} name
 * @param {string} digest
 * @param {NativeContext} context
 * @returns {import("neverthrow").Result<PinnedBuild, PinGap>}
 */
export function pinnedBuildRow(name, digest, context = DEFAULT_CONTEXT) {
	const release = context.pins.source[name]?.release;
	if (release === undefined) {
		return err({ kind: "release", message: noReleaseMessage(name) });
	}
	if (release.sourceDigest !== digest) {
		return err({ kind: "sources", message: sourcesChangedMessage(name) });
	}
	const row = release.platforms[context.platform];
	if (row === undefined) {
		return err({
			kind: "platform",
			message: noPlatformBuildMessage(name, context.platform),
		});
	}
	return ok({ repo: release.repo, tag: release.tag, ...row });
}

/**
 * Why the pinned release gives no accepted file: the pinned build is not
 * usable here (see `pinnedBuildRow`), a file with the wrong hash (named with
 * both hashes), or a file not downloaded yet.
 * @param {string} name
 * @param {string} digest
 * @param {NativeContext} context
 * @returns {string}
 */
function pinnedFileReason(name, digest, context) {
	const row = pinnedBuildRow(name, digest, context);
	if (row.isErr()) return row.error.message;
	const pinned = pinnedBuildPath(name, digest, context);
	const bytes = readBytes(pinned);
	if (bytes.isOk()) {
		return `${pinned} hashes to ${sha256Hex(bytes.value)}, but pin.json pins ${row.value.sha256}; run 'bun run native:fetch'`;
	}
	return notInstalledMessage(name);
}

/**
 * The binary of a source tool, if one is accepted for this checkout's
 * sources: the pinned download when the pin matches these sources and the
 * file hashes to the pinned SHA-256, else a local build that matches its
 * record. Otherwise the reason, naming the command that fixes it. A local
 * build with a mismatched record is named first: rebuilding it is the fix.
 * @param {string} name
 * @param {NativeContext} context
 * @returns {import("neverthrow").Result<string, string>}
 */
export function checkedSourceBinary(name, context = DEFAULT_CONTEXT) {
	const digest = sourceDigest(name, context);
	if (digest.isErr()) return err(digest.error);
	const row = pinnedBuildRow(name, digest.value, context);
	const pinned = pinnedBuildPath(name, digest.value, context);
	if (row.isOk() && hashesTo(pinned, row.value.sha256)) return ok(pinned);
	const local = localBuild(name, digest.value, context);
	if (local.isOk()) return ok(local.value);
	if (local.error.kind === "mismatch") return err(local.error.message);
	return err(pinnedFileReason(name, digest.value, context));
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
