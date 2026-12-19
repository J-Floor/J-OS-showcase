#!/usr/bin/env bun
/**
 * Runs oxlint on the paths given and prints each finding as
 * `path:line:col  rule  message`, as lint:typed does (cli.ts). oxlint cannot
 * run the typed rules, so an `oxlint-disable` comment that names only typed
 * rules looks unused to it. The pinned tsrs-lint binary's `jos oxlint` runs
 * oxlint and drops those unused-directive reports, because lint:typed is what
 * reads those comments. Every other report stays.
 *
 * Usage: bun packages/lint-typed/src/oxlint.ts [oxlint args ...]
 * Run it from the directory the paths are relative to. The args go to oxlint
 * before `-f json --deny-warnings --report-unused-disable-directives`.
 * Exit: 0 clean, 1 findings, 2 oxlint did not run or its output did not parse.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { err, ok, Result } from "neverthrow";

import { ROOT, TOOL_ERROR_EXIT } from "./constants.ts";
import { toError } from "./errors.ts";
import { resolveBinary, runInherited } from "./run.ts";
import { scopeDocument } from "./scope.ts";

/** oxlint's JS launcher, run by bun so it works wherever bun does (no `.exe`
 *  is needed on Windows). The package's exports map hides its bin, so the
 *  package.json names the launcher. */
export function oxlintCommand(): Result<string[], Error> {
	const manifestPath = Result.fromThrowable(
		() => Bun.resolveSync("oxlint/package.json", ROOT),
		toError
	)();
	if (manifestPath.isErr()) return err(manifestPath.error);
	const manifest = Result.fromThrowable(
		() =>
			JSON.parse(readFileSync(manifestPath.value, "utf8")) as {
				bin?: Record<string, string>;
			},
		toError
	)();
	if (manifest.isErr()) return err(manifest.error);
	const launcher = manifest.value.bin?.oxlint;
	if (launcher === undefined) {
		return err(new Error(`${manifestPath.value} names no oxlint bin`));
	}
	return ok([
		process.execPath,
		resolve(dirname(manifestPath.value), launcher),
	]);
}

/** Prints a tool error; returns its exit code. */
function fail(message: string): number {
	console.error(`oxlint: ${message}`);
	return TOOL_ERROR_EXIT;
}

/** Runs `tsrs-lint jos oxlint` with the oxlint args; returns the exit code. */
export async function main(
	args: string[],
	cwd: string,
	environment: Record<string, string | undefined>
): Promise<number> {
	const binary = await resolveBinary(
		ROOT,
		"tsrs-lint",
		environment,
		(line) => {
			console.error(`oxlint: ${line}`);
		}
	);
	if (binary.isErr()) return fail(binary.error.message);
	const command = oxlintCommand();
	if (command.isErr()) return fail(command.error.message);
	const document = await scopeDocument(ROOT);
	if (document.isErr()) return fail(document.error.message);
	const exit = await runInherited(
		binary.value,
		["jos", "oxlint", "--root", ROOT, ...args],
		{
			cwd,
			stdin: JSON.stringify({ ...document.value, oxlint: command.value }),
		}
	);
	if (exit.isErr()) return fail(exit.error.message);
	return exit.value;
}

if (import.meta.main) {
	process.exitCode = await main(
		process.argv.slice(2),
		process.cwd(),
		process.env
	);
}
