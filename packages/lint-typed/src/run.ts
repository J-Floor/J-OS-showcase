import { okAsync, ResultAsync } from "neverthrow";

/**
 * Finds the tsgolint binary and runs it headless on a payload: the local fork
 * build when JOS_TSGOLINT is set, else the pinned release.
 */
import { toError } from "./errors.ts";
import { describeFetchError, fetchBinary } from "./fetch.ts";
import type { Payload } from "./payload.ts";

/** Names a local tsgolint build to run instead of the pinned release. */
const BINARY_ENV = "JOS_TSGOLINT";

/** What the binary wrote, and how it ended. */
export type BinaryOutput = {
	stdout: Uint8Array;
	stderr: string;
	exitCode: number;
};

/** The binary path: JOS_TSGOLINT when set and non-empty, else the pinned download. */
export function resolveBinary(
	root: string,
	environment: Record<string, string | undefined>,
	report: (line: string) => void
): ResultAsync<string, Error> {
	const override = environment[BINARY_ENV];
	if (override !== undefined && override !== "") return okAsync(override);
	return fetchBinary(root, { report }).mapErr(
		(error) => new Error(describeFetchError(error))
	);
}

async function spawnBinary(
	binary: string,
	payload: Payload,
	root: string
): Promise<BinaryOutput> {
	const child = Bun.spawn([binary, "headless"], {
		cwd: root,
		stdin: "pipe",
		stdout: "pipe",
		stderr: "pipe",
	});
	await child.stdin.write(JSON.stringify(payload));
	await child.stdin.end();
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(child.stdout).arrayBuffer(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	return { stdout: new Uint8Array(stdout), stderr, exitCode };
}

/** Runs `binary headless` with the payload on stdin. */
export function runBinary(
	binary: string,
	payload: Payload,
	root: string
): ResultAsync<BinaryOutput, Error> {
	return ResultAsync.fromPromise(
		spawnBinary(binary, payload, root),
		toError
	).mapErr((cause) => new Error(`could not run ${binary}: ${cause.message}`));
}
