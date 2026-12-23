/**
 * Result-returning wrappers for the throwing filesystem and process calls the
 * mirror and quality scripts share. Each failure keeps the platform's own message.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { guarded as guardedWith, toError } from "@j-os/result";
import { Result, ResultAsync } from "neverthrow";

/** Runs a throwing call once, its throw turned into an `Err`. */
export function attempt<Value>(run: () => Value): Result<Value, Error> {
	return Result.fromThrowable(run, toError)();
}

/** Awaits a promise, its rejection turned into an `Err`. */
export function settle<Value>(
	promise: Promise<Value>
): ResultAsync<Value, Error> {
	return ResultAsync.fromPromise(promise, toError);
}

function removeDirectory(path: string): Result<void, Error> {
	return attempt(() => {
		rmSync(path, { recursive: true, force: true });
	});
}

/**
 * `guarded` from @j-os/result with every throw kept as an Error: runs `use`,
 * a throw or a rejection anywhere inside it turned into an `Err`. The
 * catch-all a script entry point needs around its whole run.
 */
export function guarded<Value>(
	use: () => PromiseLike<Result<Value, Error>> | Result<Value, Error>
): ResultAsync<Value, Error> {
	return new ResultAsync(
		guardedWith(() => Promise.resolve().then(use), toError)
	);
}

/**
 * Runs `use` in a fresh temporary directory, then removes it. A failed
 * removal fails the whole call, as a throw from a `finally` block did.
 */
export function withTemporaryDirectory<Value>(
	prefix: string,
	use: (
		directory: string
	) => PromiseLike<Result<Value, Error>> | Result<Value, Error>
): ResultAsync<Value, Error> {
	return attempt(() => mkdtempSync(join(tmpdir(), prefix))).asyncAndThen(
		(directory) =>
			new ResultAsync(
				Promise.resolve(guarded(() => use(directory))).then(
					(outcome) => {
						const removed = removeDirectory(directory);
						return outcome.andThen((value) =>
							removed.map(() => value)
						);
					}
				)
			)
	);
}
