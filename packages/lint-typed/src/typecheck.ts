#!/usr/bin/env bun
/**
 * Type checks with the pinned tsrs compiler: `tsc` as TypeScript 7.0.2 checks
 * (the release is built with tsrs's typescript-7-0 feature: the same standard
 * libraries, lib names, targets, version and exit codes), in Rust.
 *
 * Usage: bun packages/lint-typed/src/typecheck.ts [tsc args ...]
 * The args go to the compiler unchanged, from the current directory. The
 * binary is the pinned release (src/pin.json), fetched once and verified by
 * hash. JOS_TSRS=/path/to/tsrs overrides it (a local build).
 * Exit: the compiler's, or 2 when the binary could not be fetched or run.
 */
import { ROOT, TOOL_ERROR_EXIT } from "./constants.ts";
import { resolveBinary, runInherited } from "./run.ts";

/** Runs the compiler on the arguments; returns its exit code. */
export async function main(
	args: string[],
	cwd: string,
	environment: Record<string, string | undefined>
): Promise<number> {
	const binary = await resolveBinary(ROOT, "tsrs", environment, (line) => {
		console.error(`typecheck: ${line}`);
	});
	if (binary.isErr()) {
		console.error(`typecheck: ${binary.error.message}`);
		return TOOL_ERROR_EXIT;
	}
	const exit = await runInherited(binary.value, args, { cwd });
	if (exit.isErr()) {
		console.error(`typecheck: ${exit.error.message}`);
		return TOOL_ERROR_EXIT;
	}
	return exit.value;
}

if (import.meta.main) {
	process.exitCode = await main(
		process.argv.slice(2),
		process.cwd(),
		process.env
	);
}
