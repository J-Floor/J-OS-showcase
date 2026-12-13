import { readFileSync } from "node:fs";

import { Result } from "neverthrow";

/** A file's text, or null when it cannot be read. */
export function readTextFile(path: string | URL): string | null {
	return Result.fromThrowable(() => readFileSync(path, "utf8"))().unwrapOr(
		null
	);
}
