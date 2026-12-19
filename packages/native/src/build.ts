/**
 * Builds a source tool from this checkout's crates and installs it where
 * `checkedSourceBinary` looks for it: an addon under the digest of its
 * sources, a binary the same way, each with its own SHA-256 beside it.
 *
 *   bun packages/native/src/build.ts vite-hooks
 *   bun packages/native/src/build.ts jos-quality
 */
import { randomUUID } from "node:crypto";
import {
	chmodSync,
	copyFileSync,
	mkdirSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import {
	buildSuffix,
	EXECUTABLE_MODE,
	isWindows,
	platformKey,
	REPO_ROOT,
	type SourcePin,
	sha256Hex,
	sourceBuildPath,
	sourceDigest,
	sourceEntry,
} from "./index.js";

const LIBRARY_FILE: Partial<Record<string, (crate: string) => string>> = {
	linux: (crate) => `lib${crate}.so`,
	darwin: (crate) => `lib${crate}.dylib`,
	win32: (crate) => `${crate}.dll`,
};

/**
 * The file cargo writes for `entry` in target/release, or undefined when this
 * platform has no build of an addon.
 */
function cargoOutput(entry: SourcePin): string | undefined {
	if (entry.kind === "binary") {
		return `${entry.crate}${buildSuffix("binary", platformKey())}`;
	}
	const library = LIBRARY_FILE[process.platform];
	return library?.(entry.crate.replaceAll("-", "_"));
}

const name = process.argv[2];
if (name === undefined) {
	console.error("usage: bun packages/native/src/build.ts <tool>");
	process.exit(2);
}
const entry = sourceEntry(name);
if (entry.isErr()) {
	console.error(entry.error);
	process.exit(2);
}
const output = cargoOutput(entry.value);
if (output === undefined) {
	console.error(`no native build for ${process.platform}`);
	process.exit(1);
}

const sources = sourceDigest(name);
if (sources.isErr()) {
	console.error(sources.error);
	process.exit(1);
}
const digest = sources.value;
const cargo = Bun.spawnSync(
	["cargo", "build", "--release", "--locked", "-p", entry.value.crate],
	{ cwd: REPO_ROOT, stdio: ["inherit", "inherit", "inherit"] }
);
if (cargo.exitCode !== 0) process.exit(cargo.exitCode);

// Cargo's own answer, which honours CARGO_TARGET_DIR and .cargo/config.toml.
const metadata = Bun.spawnSync(
	["cargo", "metadata", "--format-version", "1", "--no-deps"],
	{ cwd: REPO_ROOT }
);
const { target_directory: targetDirectory } = JSON.parse(
	metadata.stdout.toString()
) as { target_directory: string };
const built = join(targetDirectory, "release", output);
const installed = sourceBuildPath(name, digest);
mkdirSync(dirname(installed), { recursive: true });
// Copied beside the final file, then renamed: no reader sees a half-written build.
const staged = `${installed}.${randomUUID()}.tmp`;
copyFileSync(built, staged);
if (entry.value.kind === "binary" && !isWindows(platformKey())) {
	chmodSync(staged, EXECUTABLE_MODE);
}
renameSync(staged, installed);
const binaryDigest = sha256Hex(await Bun.file(installed).bytes());
writeFileSync(`${installed}.sha256`, `${binaryDigest}\n`);
console.log(`${name}: sources ${digest}, binary ${binaryDigest}`);
