/**
 * Finds a binary of the pinned tsrs release and runs it: the local build when
 * its override variable is set (JOS_TSRS for the compiler, JOS_TSRS_LINT for
 * the lint runner), else the pinned release, fetched and verified by hash.
 */
import { okAsync, ResultAsync } from "neverthrow";

import { toError } from "./errors.ts";
import { describeFetchError, fetchBinary, type Tool } from "./fetch.ts";

/** Names a local build to run instead of the pinned release, per tool. */
const OVERRIDE_ENV: Record<Tool, string> = {
	tsrs: "JOS_TSRS",
	"tsrs-lint": "JOS_TSRS_LINT",
};

/** The binary path: the tool's override when set and non-empty, else the pinned download. */
export function resolveBinary(
	root: string,
	tool: Tool,
	environment: Record<string, string | undefined>,
	report: (line: string) => void
): ResultAsync<string, Error> {
	const override = environment[OVERRIDE_ENV[tool]];
	if (override !== undefined && override !== "") return okAsync(override);
	return fetchBinary(root, tool, { report }).mapErr(
		(error) => new Error(describeFetchError(error))
	);
}

/** Spawns `binary` with `args` in `cwd`, its stdout and stderr the caller's,
 *  and `stdin` written to it when given; resolves to its exit code. */
async function spawnInherited(
	binary: string,
	args: string[],
	{ cwd, stdin }: { cwd: string; stdin?: string }
): Promise<number> {
	if (stdin === undefined) {
		return Bun.spawn([binary, ...args], {
			cwd,
			stdin: "inherit",
			stdout: "inherit",
			stderr: "inherit",
		}).exited;
	}
	const child = Bun.spawn([binary, ...args], {
		cwd,
		stdin: "pipe",
		stdout: "inherit",
		stderr: "inherit",
	});
	await child.stdin.write(stdin);
	await child.stdin.end();
	return child.exited;
}

/** Runs `binary` with `args` in `cwd`, its stdout and stderr the caller's, and
 *  `stdin` written to it when given. Resolves to its exit code. */
export function runInherited(
	binary: string,
	args: string[],
	options: { cwd: string; stdin?: string }
): ResultAsync<number, Error> {
	return ResultAsync.fromPromise(
		spawnInherited(binary, args, options),
		toError
	).mapErr((cause) => new Error(`could not run ${binary}: ${cause.message}`));
}
