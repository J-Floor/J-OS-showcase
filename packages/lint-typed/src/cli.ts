#!/usr/bin/env bun
/**
 * Runs the typed rules with the pinned tsrs-lint binary and prints each
 * finding as `path:line:col  rule  message`. Each package's own
 * lint-typed.config.ts says what it lints and which rules apply; this loads
 * them (scope.ts) and the binary's `jos lint` does the rest: the file
 * selection, the rule groups, the typed program, the disable comments (an
 * `oxlint-disable` comment that suppresses nothing is a finding too) and the
 * report.
 *
 * Usage: bun packages/lint-typed/src/cli.ts [--format json] [path ...]
 * With no path, the command lints what lies under the directory it runs in, so
 * the repo root lints every package and a package's lint script lints itself.
 * `--format json` prints the findings as one JSON array (for a test or a tool).
 * The binary is the pinned release (src/pin.json), fetched once and verified by
 * hash. JOS_TSRS_LINT=/path/to/tsrs-lint overrides it (a local build).
 * Exit: 0 clean, 1 findings, 2 tool error or bad usage.
 */
import { ROOT, TOOL_ERROR_EXIT } from "./constants.ts";
import { resolveBinary, runInherited } from "./run.ts";
import { scopeDocument } from "./scope.ts";

/** Prints a tool error; returns its exit code. */
function fail(message: string): number {
	console.error(`lint:typed: ${message}`);
	return TOOL_ERROR_EXIT;
}

/** Runs `tsrs-lint jos lint` on the arguments; returns the exit code. */
export async function main(
	args: string[],
	environment: Record<string, string | undefined>
): Promise<number> {
	const binary = await resolveBinary(
		ROOT,
		"tsrs-lint",
		environment,
		(line) => {
			console.error(`lint:typed: ${line}`);
		}
	);
	if (binary.isErr()) return fail(binary.error.message);
	const document = await scopeDocument(ROOT);
	if (document.isErr()) return fail(document.error.message);
	const exit = await runInherited(
		binary.value,
		["jos", "lint", "--root", ROOT, ...args],
		{ cwd: process.cwd(), stdin: JSON.stringify(document.value) }
	);
	if (exit.isErr()) return fail(exit.error.message);
	return exit.value;
}

if (import.meta.main) {
	process.exitCode = await main(process.argv.slice(2), process.env);
}
