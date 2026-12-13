// Private files and folders: 0600 files, 0700 folders. Nothing is written through a link.
import { randomUUID } from "node:crypto";
import {
	chmodSync,
	mkdirSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { err, Result, ResultAsync } from "neverthrow";

const FILE_MODE = 0o600;
const DIR_MODE = 0o700;

/** Creates the folder if needed, and sets it to 0700 whatever the umask or an earlier run left. */
export function ensurePrivateDirectory(
	directory: string
): Result<void, unknown> {
	return Result.fromThrowable(() => {
		mkdirSync(directory, { recursive: true, mode: DIR_MODE });
		chmodSync(directory, DIR_MODE);
	})();
}

// Writes a fresh 0600 temp file beside the target, then renames it over the
// target. The temp name is created exclusively, and rename replaces a symlink
// at the target itself, so nothing is written through a link.
export function writePrivateFile(
	path: string,
	text: string
): Result<void, unknown> {
	const temporaryPath = join(
		dirname(path),
		`.${basename(path)}.${randomUUID()}.tmp`
	);
	const written = Result.fromThrowable(() => {
		writeFileSync(temporaryPath, text, { mode: FILE_MODE, flag: "wx" });
		chmodSync(temporaryPath, FILE_MODE);
		renameSync(temporaryPath, path);
	})();
	if (written.isErr()) {
		// The write already failed; a leftover temp file is the lesser problem.
		Result.fromThrowable(() => {
			rmSync(temporaryPath, { force: true });
		})().unwrapOr(null);
	}
	return written;
}

/** Reads and parses a JSON file. "missing" when it cannot be read, "unreadable" when it is not JSON. */
export function readJsonFile(
	path: string
): ResultAsync<unknown, "missing" | "unreadable"> {
	return ResultAsync.fromPromise(
		readFile(path, "utf8"),
		() => "missing" as const
	).andThen((text) =>
		Result.fromThrowable(
			(raw: string) => JSON.parse(raw) as unknown,
			() => "unreadable" as const
		)(text)
	);
}

/** Reads a cache file and parses it. `errors` is what to report when the file is missing or not JSON. */
export async function readCachedJson<Value, Failure>(
	path: string,
	parse: (value: unknown) => Result<Value, Failure>,
	errors: { missing: Failure; unreadable: Failure }
): Promise<Result<Value, Failure>> {
	const parsed = await readJsonFile(path);
	if (parsed.isErr())
		return err(parsed.error === "missing" ? errors.missing : errors.unreadable);
	return parse(parsed.value);
}

/** Best-effort cache write: the folder is made private, the file written 0600, and any error dropped. */
export function writeCacheFile(path: string, text: string): void {
	ensurePrivateDirectory(dirname(path))
		.andThen(() => writePrivateFile(path, text))
		.match(
			() => null,
			() => null
		);
}
