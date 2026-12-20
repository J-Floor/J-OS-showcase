/**
 * Helpers that several modules of the affected check share: hashing, the
 * length-prefixed frame of hashed fields, reads that yield undefined instead of
 * throwing, the turbo config, and git. A leaf: it imports no sibling module.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import { Result } from "neverthrow";

export const TEST_FILE_PATTERN = /\.(?:test|spec)\.(?:[cm]?[jt]sx?)$/;

/** The value of `action`, or undefined when it throws. */
export function valueOrUndefined<Value>(
	action: () => Value
): Value | undefined {
	return Result.fromThrowable(action)().unwrapOr(undefined);
}

export function sha256(data: string | Buffer): string {
	return createHash("sha256").update(data).digest("hex");
}

/** Length-prefixed fields. Lengths count UTF-16 units, and the text is read back the same way. */
function frame(fields: readonly string[]): string {
	return fields.map((field) => `${field.length}:${field}`).join("");
}

/** The digest of `frame(fields)`. */
export function sha256Fields(fields: readonly string[]): string {
	return sha256(frame(fields));
}

export function toPosix(filePath: string): string {
	return filePath.split(path.sep).join("/");
}

/** The text of a file, or undefined when it cannot be read. */
export function readTextOrUndefined(filePath: string): string | undefined {
	return valueOrUndefined(() => readFileSync(filePath, "utf8"));
}

/** The parsed JSON of a text, or undefined when it is not JSON. */
export function parseJsonOrUndefined(text: string): unknown {
	return valueOrUndefined(() => JSON.parse(text) as unknown);
}

/** True for an array of strings only: the shape of a list read from disk. */
export function isStringArray(value: unknown): value is string[] {
	return (
		Array.isArray(value) && value.every((item) => typeof item === "string")
	);
}

/** The parsed turbo.json of a repository, or undefined when it cannot be read or parsed. */
export function turboConfigOf(repositoryRoot: string): unknown {
	const text = readTextOrUndefined(path.join(repositoryRoot, "turbo.json"));
	return text === undefined ? undefined : parseJsonOrUndefined(text);
}

/** A listing of a large repository is above the default of 1 MB. */
const GIT_MAX_BUFFER = 268_435_456;

/** The stdout of git run in `cwd`, or undefined when git fails or cannot start. */
export function gitStdout(
	cwd: string,
	args: readonly string[]
): string | undefined {
	const gitBinary = Bun.which("git") ?? "/usr/bin/git";
	const result = spawnSync(gitBinary, [...args], {
		cwd,
		encoding: "utf8",
		maxBuffer: GIT_MAX_BUFFER,
	});
	if (result.status !== 0 || result.error !== undefined) return undefined;
	return result.stdout;
}
