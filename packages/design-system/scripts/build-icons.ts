import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { toError } from "@j-os/result";
import { err, errAsync, ok, Result, ResultAsync } from "neverthrow";
import subsetFont from "subset-font";

import {
	displayPath,
	ICON_LIST,
	iconCharacters,
	iconGlyphId,
	listedIconNames,
	openFont,
	SOURCE_FONT,
	SUBSET_FONT,
} from "./icons.ts";

const LIGATURE_INPUT = "abcdefghijklmnopqrstuvwxyz0123456789_";
const KEPT_FEATURES = ["liga", "rlig", "ccmp", "locl", "calt"];

const REPO_ROOT = join(import.meta.dirname, "../../..");

/** The icon names the code uses: the Rust scan (`jos-quality icons-used`), run through the native
 *  runner, one name a line. */
function usedIconNames(): Result<string[], Error> {
	const run = spawnSync(
		process.execPath,
		[
			join(REPO_ROOT, "packages/native/src/run.ts"),
			"jos-quality",
			"--repo",
			REPO_ROOT,
			"icons-used",
		],
		{ encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }
	);
	if (run.error !== undefined) return err(run.error);
	if (run.status !== 0) {
		return err(
			new Error(
				`icons-used exited with ${run.status ?? run.signal}; see the message above`
			)
		);
	}
	return ok(run.stdout.split("\n").filter(Boolean));
}

const write = Result.fromThrowable(writeFileSync, toError);
const readSource = Result.fromThrowable(
	() => readFileSync(SOURCE_FONT),
	toError
);

function buildSubset(names: string[]): ResultAsync<Buffer, Error> {
	return iconCharacters(names)
		.andThen((characters) =>
			readSource().map((source) => ({ characters, source }))
		)
		.asyncAndThen(({ characters, source }) =>
			// Layout closure would pull in every ligature spellable from the letters.
			ResultAsync.fromPromise(
				subsetFont(source, LIGATURE_INPUT + characters.join(""), {
					targetFormat: "woff2",
					noLayoutClosure: true,
					keepFeatures: KEPT_FEATURES,
				}),
				toError
			)
		);
}

function check(): Result<void, Error> {
	return Result.combine([listedIconNames(), usedIconNames()]).andThen(
		([listedNames, used]) => {
			const listed = new Set(listedNames);
			const missing = used.filter((name) => !listed.has(name));
			if (missing.length > 0) {
				return err(
					new Error(
						`Icons used in code but missing from ${displayPath(ICON_LIST)}: ${missing.join(", ")}. Run \`bun run icons:build\`.`
					)
				);
			}
			return openFont(SUBSET_FONT).andThen((subset) => {
				const unrendered = [...listed].filter(
					(name) => iconGlyphId(subset, name) === undefined
				);
				return unrendered.length > 0
					? err(
							new Error(
								`${displayPath(SUBSET_FONT)} does not render: ${unrendered.join(", ")}. Run \`bun run icons:build\`.`
							)
						)
					: ok();
			});
		}
	);
}

function build(): ResultAsync<void, Error> {
	const used = usedIconNames();
	if (used.isErr()) return errAsync(used.error);
	const names = used.value;
	return write(ICON_LIST, names.join("\n") + "\n").asyncAndThen(() =>
		buildSubset(names)
			.andThen((subset) => write(SUBSET_FONT, subset))
			.andThen(check)
	);
}

// `--check` moved to the Rust gate (`bun run icons:check`); never rebuild on a stale habit.
const unknownArguments = process.argv.slice(2);
const finished: Result<void, Error> =
	unknownArguments.length > 0
		? err(
				new Error(
					`Unknown argument ${unknownArguments.join(" ")}. Use \`bun run icons:check\` to check; this script only rebuilds.`
				)
			)
		: await build();
if (finished.isErr()) {
	process.stderr.write(`${finished.error.message}\n`);
	process.exitCode = 1;
}
