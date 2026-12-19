/**
 * Test helpers shared by the source-tool tests: a git checkout of a few
 * files, and a local build written as `build.ts` writes it (the binary beside
 * a `.sha256` record). Test-only: nothing at run time imports it.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
	type NativeContext,
	type SourceReleasePlatform,
	sha256Hex,
	sourceBuildPath,
	sourceDigest,
} from "./index.js";

/** The `platforms` rows of a release. */
export type Platforms = Record<string, SourceReleasePlatform>;

/**
 * `context` with tool `name` pinned as released from the sources of `digest`
 * (today's sources when omitted), with `platforms` as its rows.
 */
export function withRelease(
	context: NativeContext,
	name: string,
	platforms: Platforms,
	digest?: string
): NativeContext {
	const pin = context.pins.source[name];
	if (pin === undefined) return context;
	// A digest that cannot be read leaves "" here: the test then fails on its own assertion.
	const sourceDigestOf = digest ?? sourceDigest(name, context).unwrapOr("");
	return {
		...context,
		pins: {
			...context.pins,
			source: {
				...context.pins.source,
				[name]: {
					...pin,
					release: {
						repo: "example/tools",
						tag: "rust-tools-1",
						sourceDigest: sourceDigestOf,
						platforms,
					},
				},
			},
		},
	};
}

/** Runs git in `cwd`. The tests read the files it leaves, not its output. */
function git(cwd: string, args: string[]): void {
	// oxlint-disable-next-line no-os-command-from-path -- the developer's own git, as every repo script uses
	spawnSync("git", args, { cwd, encoding: "utf8" });
}

/** Creates a git checkout in `work` holding `files` (paths relative to `work`), staged. */
export function gitCheckout(work: string, files: Record<string, string>): void {
	git(work, ["init", "-q"]);
	for (const [path, text] of Object.entries(files)) {
		mkdirSync(dirname(join(work, path)), { recursive: true });
		writeFileSync(join(work, path), text);
	}
	git(work, ["add", "."]);
}

/** Writes a local build of tool `name` for the sources of `context`, with its record. Returns its path. */
export function recordLocalBuild(
	context: NativeContext,
	name: string,
	bytes: Uint8Array
): string {
	// A digest that cannot be read leaves "" here: the test then fails on its own assertion.
	const digest = sourceDigest(name, context).unwrapOr("");
	const binary = sourceBuildPath(name, digest, context);
	mkdirSync(dirname(binary), { recursive: true });
	writeFileSync(binary, bytes);
	writeFileSync(`${binary}.sha256`, `${sha256Hex(bytes)}\n`);
	return binary;
}
