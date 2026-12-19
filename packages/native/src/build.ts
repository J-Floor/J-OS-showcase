/**
 * Builds a source addon from this checkout's crates and installs it where
 * `loadSourceAddon` looks for it: under the digest of its sources, with the
 * binary's own SHA-256 beside it.
 *
 *   bun packages/native/src/build.ts vite-hooks
 */
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import pinFile from "../pin.json";

import {
	REPO_ROOT,
	sha256Hex,
	sourceBuildPath,
	sourceDigest,
} from "./index.js";

const LIBRARY_FILE: Record<string, (crate: string) => string> = {
	linux: (crate) => `lib${crate}.so`,
	darwin: (crate) => `lib${crate}.dylib`,
	win32: (crate) => `${crate}.dll`,
};

const name = process.argv[2];
if (name === undefined) {
	console.error("usage: bun packages/native/src/build.ts <addon>");
	process.exit(2);
}
const entry = pinFile.source[name as keyof typeof pinFile.source] as
	| { crate: string }
	| undefined;
if (entry === undefined) {
	console.error(`no source addon "${name}" in pin.json`);
	process.exit(2);
}
const libraryFile = LIBRARY_FILE[process.platform];
if (libraryFile === undefined) {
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
	["cargo", "build", "--release", "--locked", "-p", entry.crate],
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
const built = join(
	targetDirectory,
	"release",
	libraryFile(entry.crate.replaceAll("-", "_"))
);
const installed = sourceBuildPath(name, digest);
mkdirSync(dirname(installed), { recursive: true });
copyFileSync(built, installed);
const binaryDigest = sha256Hex(await Bun.file(installed).bytes());
writeFileSync(`${installed}.sha256`, `${binaryDigest}\n`);
console.log(`${name}: sources ${digest}, binary ${binaryDigest}`);
