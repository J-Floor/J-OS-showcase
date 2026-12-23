import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { Result } from "neverthrow";

import { rawEntryHashes } from "./denyHash.ts";
import { type Finding, PLANTED, scan } from "./gate.ts";
import { listWorkingTree } from "./leakCheck.ts";
import { isExcludedPath } from "./snapshot.ts";

/** The hashed denylist for plaintext test entries, built as `--raw` lines are. */
export function hashedDenylist(...entries: string[]): Set<string> {
	return new Set(entries.flatMap((entry) => rawEntryHashes(entry)));
}

export function git(cwd: string, ...args: string[]): string {
	const result = Bun.spawnSync([
		"git",
		"-C",
		cwd,
		"-c",
		"user.name=Test",
		"-c",
		"user.email=test@example.com",
		"-c",
		"commit.gpgsign=false",
		...args,
	]);
	if (result.exitCode !== 0) throw new Error(result.stderr.toString());
	return result.stdout.toString().trim();
}

export function writeTree(
	directory: string,
	files: Record<string, string | Uint8Array>
): void {
	for (const [path, content] of Object.entries(files)) {
		const full = join(directory, path);
		mkdirSync(dirname(full), { recursive: true });
		writeFileSync(full, content);
	}
}

export function commitAll(
	cwd: string,
	files: Record<string, string | Uint8Array>
): void {
	writeTree(cwd, files);
	git(cwd, "add", "-A");
	git(cwd, "commit", "-q", "-m", "init");
}

/** The value of a Result expected to be `Ok`; an `Err` fails the test. */
export async function unwrapped<Value>(
	pending: PromiseLike<Result<Value, Error>> | Result<Value, Error>
): Promise<Value> {
	const result = await pending;
	return result._unsafeUnwrap();
}

/**
 * The gate's findings in a checkout, scanned in place: everything in the files
 * that the mirror publishes, or the secrets in the files that stay private.
 */
export function scanWorkingTree(
	repository: string,
	scope: "published" | "private"
): Promise<Finding[]> {
	const isPrivate = scope === "private";
	const files = listWorkingTree(repository).filter(
		(path) => isExcludedPath(path) === isPrivate
	);
	return unwrapped(
		scan(repository, {
			denylist: hashedDenylist(PLANTED.name),
			files,
			...(isPrivate ? { only: "secrets" as const } : {}),
		})
	);
}

/**
 * The repository's leak-lint config without the rules that find the planted
 * key, written under `.git` in `repository` so that no scan reads it.
 */
export function withoutSecretRule(repository: string): string {
	const config = readFileSync(
		join(import.meta.dir, "leak-lint.toml"),
		"utf8"
	);
	const path = join(repository, ".git", "leak-lint.toml");
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(
		path,
		`${config}\n[secrets]\nignore_rules = ["aws-access-token", "generic-api-key"]\n`
	);
	return path;
}

/** The error of a Result expected to be `Err`; an `Ok` fails the test. */
export async function failed<Value>(
	pending: PromiseLike<Result<Value, Error>> | Result<Value, Error>
): Promise<Error> {
	const result = await pending;
	return result._unsafeUnwrapErr();
}
