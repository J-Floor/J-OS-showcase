import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { okAsync, type Result, type ResultAsync } from "neverthrow";

import { rawEntryHashes } from "./denyHash.ts";
import { type Finding, type GateOptions, PLANTED, scan } from "./gate.ts";
import { copyWorkingTree, listWorkingTree } from "./leakCheck.ts";
import { isExcludedPath } from "./snapshot.ts";

const AWS_KEY_PATTERN = new RegExp(`${["AKI", "A"].join("")}[A-Z2-7]{16}`);
const ALL_FILES = new Bun.Glob("**");

/** The hashed denylist for plaintext test entries, built as `--raw` lines are. */
export function hashedDenylist(...entries: string[]): Set<string> {
	return new Set(entries.flatMap((entry) => rawEntryHashes(entry)));
}

export function fakeGitleaks(directory: string): ResultAsync<Finding[], Error> {
	const findings: Finding[] = [];
	const files = ALL_FILES.scanSync({ cwd: directory, dot: true });
	for (const file of files) {
		const full = join(directory, file);
		if (!lstatSync(full).isFile()) continue;
		readFileSync(full, "utf8")
			.split("\n")
			.forEach((line, index) => {
				if (AWS_KEY_PATTERN.test(line)) {
					findings.push({ layer: "gitleaks", file, line: index + 1 });
				}
			});
	}
	return okAsync(findings);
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
	pending: PromiseLike<Result<Value, Error>>
): Promise<Value> {
	const result = await pending;
	return result._unsafeUnwrap();
}

/** The gate's findings in the files of a checkout that the mirror publishes, scanned in a copy under `scratch`. */
export function scanWorkingTree(options: {
	repository: string;
	scratch: string;
	gitleaks: GateOptions["gitleaks"];
}): Promise<Finding[]> {
	const { repository, scratch, gitleaks } = options;
	const files = listWorkingTree(repository).filter(
		(path) => !isExcludedPath(path)
	);
	copyWorkingTree(repository, scratch, files);
	return unwrapped(
		scan(scratch, { denylist: hashedDenylist(PLANTED.name), gitleaks })
	);
}

/** The error of a Result expected to be `Err`; an `Ok` fails the test. */
export async function failed<Value>(
	pending: PromiseLike<Result<Value, Error>>
): Promise<Error> {
	const result = await pending;
	return result._unsafeUnwrapErr();
}
