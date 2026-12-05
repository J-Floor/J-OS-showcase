/**
 * Result-returning wrappers for the throwing filesystem and process calls the
 * mirror and quality scripts share. Each failure keeps the platform's own message.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Result, ResultAsync } from "neverthrow";

import { guarded as guardedWith, toError } from "@j-os/result";

/** Runs a throwing call once, its throw turned into an `Err`. */
export function attempt<T>(run: () => T): Result<T, Error> {
  return Result.fromThrowable(run, toError)();
}

/** Awaits a promise, its rejection turned into an `Err`. */
export function settle<T>(promise: Promise<T>): ResultAsync<T, Error> {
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
export function guarded<T>(
  use: () => PromiseLike<Result<T, Error>> | Result<T, Error>,
): ResultAsync<T, Error> {
  return new ResultAsync(
    guardedWith(() => Promise.resolve().then(use), toError),
  );
}

/**
 * Runs `use` in a fresh temporary directory, then removes it. A failed
 * removal fails the whole call, as a throw from a `finally` block did.
 */
export function withTemporaryDirectory<T>(
  prefix: string,
  use: (directory: string) => PromiseLike<Result<T, Error>>,
): ResultAsync<T, Error> {
  return attempt(() => mkdtempSync(join(tmpdir(), prefix))).asyncAndThen(
    (directory) =>
      new ResultAsync(
        Promise.resolve(guarded(() => use(directory))).then((outcome) => {
          const removed = removeDirectory(directory);
          return outcome.andThen((value) => removed.map(() => value));
        }),
      ),
  );
}
