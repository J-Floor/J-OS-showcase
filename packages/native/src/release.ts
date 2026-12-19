/**
 * Plans, pins, stages and smoke-tests the release of the Rust source tools
 * (vite-hooks, jos-quality, jos-coverage), for CI. Commands, in the
 * order CI runs them:
 *
 *   plan                          prints needed= and tag= for
 *                                 $GITHUB_OUTPUT: whether any tool lacks a
 *                                 release of its current sources, and the
 *                                 tag such a release has
 *   pin --assets <dir> --tag <t>  hashes the built files in <dir> and writes
 *                                 each tool's release block into
 *                                 packages/native/pin.json
 *   stage --out <dir>             copies this checkout's builds to <dir>
 *                                 under their asset names (<tool>-<platform>,
 *                                 .node for the addon, .exe on Windows)
 *   smoke                         loads vite-hooks and runs each binary once
 */
import { type SpawnSyncReturns, spawnSync } from "node:child_process";
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { err, ok, Result } from "neverthrow";

import {
	buildSuffix,
	checkedSourceBinary,
	DEFAULT_CONTEXT,
	loadSourceAddon,
	type NativeContext,
	type Pins,
	type SourcePin,
	type SourceReleasePlatform,
	sha256Hex,
	sourceDigest,
	sourceEntry,
} from "./index.js";

export const SHOWCASE_REPO = "J-Floor/J-OS-showcase";
export const PLATFORMS = [
	"linux-x64",
	"linux-arm64",
	"darwin-arm64",
	"win32-x64",
];

const PIN_FILE = join("packages", "native", "pin.json");
const TAG_DIGEST_LENGTH = 12;
const TAG_PREFIX = "rust-tools-";

type Plan = { isNeeded: boolean; tag: string };

/** The file a tool's build for `platform` is published as. */
export function assetName(
	tool: string,
	kind: SourcePin["kind"],
	platform: string
): string {
	return `${tool}-${platform}${buildSuffix(kind, platform)}`;
}

/** The source tools of pin.json, in pin.json's order: the tools this release builds. */
function toolNames(context: NativeContext): string[] {
	return Object.keys(context.pins.source);
}

/** A source tool's entry in pin.json, with the digest of its sources here. */
function currentSources(
	tool: string,
	context: NativeContext
): Result<{ pin: SourcePin; digest: string }, string> {
	return sourceEntry(tool, context).andThen((pin) =>
		sourceDigest(tool, context).map((digest) => ({ pin, digest }))
	);
}

/**
 * Whether the source tools need a new release, and the tag it would have:
 * needed when a tool has no release, or one built from other sources.
 */
export function planRelease(context: NativeContext): Result<Plan, string> {
	const digests: string[] = [];
	let isNeeded = false;
	for (const tool of toolNames(context)) {
		const current = currentSources(tool, context);
		if (current.isErr()) return err(current.error);
		const { pin, digest } = current.value;
		digests.push(digest);
		if (pin.release?.sourceDigest !== digest) isNeeded = true;
	}
	const combined = sha256Hex(new TextEncoder().encode(digests.join("\n")));
	const digest = combined.slice(0, TAG_DIGEST_LENGTH);
	return ok({ isNeeded, tag: `${TAG_PREFIX}${digest}` });
}

/** The lines `plan` writes, in the form `$GITHUB_OUTPUT` reads. */
export function planLines(context: NativeContext = DEFAULT_CONTEXT) {
	return planRelease(context).map(
		(plan) => `needed=${plan.isNeeded}\ntag=${plan.tag}\n`
	);
}

type PinInput = {
	context: NativeContext;
	/** Directory holding every built file, named by `assetName`. */
	assetsDirectory: string;
	tag: string;
};

/**
 * Writes each source tool's `release` block from the files in
 * `assetsDirectory`. Nothing is written when one tool × platform file is
 * missing. Writing the same files twice leaves pin.json unchanged.
 */
export function pinReleases({
	context,
	assetsDirectory,
	tag,
}: PinInput): Result<Pins, string> {
	const source: Record<string, SourcePin> = {};
	for (const tool of toolNames(context)) {
		const current = currentSources(tool, context);
		if (current.isErr()) return err(current.error);
		const { pin, digest } = current.value;
		const platforms: Record<string, SourceReleasePlatform> = {};
		for (const platform of PLATFORMS) {
			const asset = assetName(tool, pin.kind, platform);
			const path = join(assetsDirectory, asset);
			if (!existsSync(path)) {
				return err(`@j-os/native: missing release asset ${path}`);
			}
			platforms[platform] = {
				asset,
				sha256: sha256Hex(readFileSync(path)),
			};
		}
		source[tool] = {
			...pin,
			release: {
				repo: SHOWCASE_REPO,
				tag,
				sourceDigest: digest,
				platforms,
			},
		};
	}
	const pins: Pins = {
		...context.pins,
		source: { ...context.pins.source, ...source },
	};
	const write = Result.fromThrowable(
		() => {
			writeFileSync(
				join(context.repositoryRoot, PIN_FILE),
				`${JSON.stringify(pins, null, "\t")}\n`
			);
		},
		(cause) => `@j-os/native: could not write pin.json: ${String(cause)}`
	);
	return write().map(() => pins);
}

/**
 * A cheap run of each Rust source tool binary: the arguments, the exit code it must
 * exit with, and text its stderr must contain.
 */
const SMOKE_RUNS: Record<
	string,
	{ args: string[]; exitCode: number; stderr?: string }
> = {
	// Lists the workspace's packages from the current directory.
	"jos-quality": { args: ["coverage-packages"], exitCode: 0 },
	// No command: prints the usage and fails.
	"jos-coverage": { args: [], exitCode: 1, stderr: "usage: jos-coverage" },
};

/**
 * The stderr of a finished process, or null when it did not start. The type
 * of `stderr` says it is always a string; this states the exception.
 */
function stderrOf(result: SpawnSyncReturns<string>): string | null {
	return result.stderr;
}

/** Runs each Rust source tool binary once and checks its exit code and stderr. */
export function smokeBinaries(context: NativeContext): Result<void, string> {
	for (const [tool, run] of Object.entries(SMOKE_RUNS)) {
		const binary = checkedSourceBinary(tool, context);
		if (binary.isErr()) return err(binary.error);
		const result = spawnSync(binary.value, run.args, {
			cwd: context.repositoryRoot,
			encoding: "utf8",
		});
		if (result.error !== undefined) {
			return err(`${tool} could not start: ${result.error.message}`);
		}
		const stderr = stderrOf(result);
		if (stderr === null) {
			return err(`${tool} could not start: no output`);
		}
		if (result.status !== run.exitCode) {
			return err(
				`${tool} exited ${result.status}, expected ${run.exitCode}: ${stderr.trim()}`
			);
		}
		if (run.stderr !== undefined && !stderr.includes(run.stderr)) {
			return err(`${tool} stderr does not contain "${run.stderr}"`);
		}
	}
	return ok(undefined);
}

/**
 * Copies each source tool's build for this checkout into
 * `outputDirectory`, under its asset name, and returns those names.
 */
export function stageBuilds(
	outputDirectory: string,
	context: NativeContext = DEFAULT_CONTEXT
): Result<string[], string> {
	const names: string[] = [];
	for (const tool of toolNames(context)) {
		const pin = sourceEntry(tool, context);
		if (pin.isErr()) return err(pin.error);
		const built = checkedSourceBinary(tool, context);
		if (built.isErr()) return err(built.error);
		const name = assetName(tool, pin.value.kind, context.platform);
		const copy = Result.fromThrowable(
			() => {
				mkdirSync(outputDirectory, { recursive: true });
				copyFileSync(built.value, join(outputDirectory, name));
			},
			(cause) => `@j-os/native: could not stage ${name}: ${String(cause)}`
		);
		const copied = copy();
		if (copied.isErr()) return err(copied.error);
		names.push(name);
	}
	return ok(names);
}

function flagValue(args: string[], name: string): string | undefined {
	const index = args.indexOf(name);
	return index === -1 ? undefined : args[index + 1];
}

function main(argv: string[]): Result<string, string> {
	const [command, ...rest] = argv;
	if (command === "plan") return planLines();
	if (command === "pin") {
		const assetsDirectory = flagValue(rest, "--assets");
		const tag = flagValue(rest, "--tag");
		if (assetsDirectory === undefined || tag === undefined) {
			return err("usage: release.ts pin --assets <dir> --tag <tag>");
		}
		return pinReleases({
			context: DEFAULT_CONTEXT,
			assetsDirectory,
			tag,
		}).map(
			() => `pinned ${toolNames(DEFAULT_CONTEXT).join(", ")} to ${tag}\n`
		);
	}
	if (command === "stage") {
		const outputDirectory = flagValue(rest, "--out");
		if (outputDirectory === undefined) {
			return err("usage: release.ts stage --out <dir>");
		}
		return stageBuilds(outputDirectory).map(
			(names) => `staged ${names.join(" ")}\n`
		);
	}
	if (command === "smoke") {
		return loadSourceAddon("vite-hooks")
			.andThen(() => smokeBinaries(DEFAULT_CONTEXT))
			.map(() => "smoke: vite-hooks loads, every binary runs\n");
	}
	return err(
		"usage: release.ts plan | pin --assets <dir> --tag <tag> | stage --out <dir> | smoke"
	);
}

if (import.meta.main) {
	const result = main(process.argv.slice(2));
	if (result.isErr()) {
		console.error(result.error);
		process.exit(1);
	}
	process.stdout.write(result.value);
}
