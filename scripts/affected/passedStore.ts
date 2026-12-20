/**
 * The pass record on disk. One directory per test file, named by the hash of its
 * path, holds that test's entries: one JSON file per entry, written to a
 * temporary name and renamed. Only the newest entries are kept. A test directory
 * untouched for 30 days is removed, at most once a day.
 */
import { randomUUID } from "node:crypto";
import {
	mkdirSync,
	readdirSync,
	renameSync,
	rmSync,
	statSync,
	unlinkSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import path from "node:path";

import { Result } from "neverthrow";

import {
	gitStdout,
	isStringArray,
	parseJsonOrUndefined,
	readTextOrUndefined,
	sha256,
	valueOrUndefined,
} from "./shared.ts";

/** Bump when the entry format changes: old entries then count as absent. */
export const ENTRY_VERSION = 5;
const HASH_PATTERN = /^[0-9a-f]{64}$/;
const STORE_NAME = "jos-check-affected-passed";
const PRUNE_MARKER = ".pruned";
const DAY_MS = 86_400_000;
const PRUNE_AGE_DAYS = 30;
const PRUNE_AGE_MS = PRUNE_AGE_DAYS * DAY_MS;
const PRUNE_INTERVAL_MS = DAY_MS;
const ENTRIES_KEPT = 8;
/** Entries of plain runs change with every edit: a few are enough, and they leave the others alone. */
const WIDE_ENTRIES_KEPT = 2;
const WIDE_SUFFIX = ".wide.json";

export type Entry = {
	v: number;
	test: string;
	/** The glob modules the pass used. */
	modules: string[];
	/** The other repository files the run loaded that the static closure does not hold. */
	loaded: string[];
	/**
	 * The files of which a function ran. The other code files of the closure are hashed by their
	 * skeletons. Absent when the run did not say: every file is hashed whole.
	 */
	ran?: string[] | undefined;
	/** The run did not list its files: the hash covers every glob target of the test. */
	isWide: boolean;
	/** The hash covers the whole checkout (see `repositoryState.ts`), not the files the test loads. */
	isRepository: boolean;
	hash: string;
};

function fileNameOf(hash: string, isWide: boolean): string {
	return `${hash}${isWide ? WIDE_SUFFIX : ".json"}`;
}

type StoredEntry = { entry: Entry; modified: number };

function attempt(action: () => void): boolean {
	return Result.fromThrowable(action)().isOk();
}

function gitCommonDirectory(repositoryRoot: string): string | undefined {
	const stdout = gitStdout(repositoryRoot, ["rev-parse", "--git-common-dir"]);
	if (stdout === undefined) return undefined;
	return path.resolve(repositoryRoot, stdout.trim());
}

/** The configured directory, or the store in the repository's shared git directory. */
export function storeDirectoryOf(
	repositoryRoot: string,
	configured: string | undefined
): string | undefined {
	if (configured !== undefined) return configured;
	const common = gitCommonDirectory(repositoryRoot);
	return common === undefined ? undefined : path.join(common, STORE_NAME);
}

function testDirectoryOf(store: string, testFile: string): string {
	return path.join(store, sha256(testFile));
}

function touchDirectory(directory: string, now: number): void {
	const stamp = new Date(now);
	attempt(() => {
		utimesSync(directory, stamp, stamp);
	});
}

/** Marks a test as used now, so pruning keeps it. */
export function touchTest(store: string, testFile: string, now: number): void {
	touchDirectory(testDirectoryOf(store, testFile), now);
}

/** The flags and the hash of an entry are well formed. */
function hasEntryFlags(entry: Record<string, unknown>): boolean {
	return (
		typeof entry.isWide === "boolean" &&
		typeof entry.isRepository === "boolean" &&
		typeof entry.hash === "string" &&
		HASH_PATTERN.test(entry.hash)
	);
}

function isEntry(
	value: unknown,
	testFile: string,
	fileName: string
): value is Entry {
	if (typeof value !== "object" || value === null) return false;
	const entry = value as Record<string, unknown>;
	return (
		entry.v === ENTRY_VERSION &&
		entry.test === testFile &&
		isStringArray(entry.modules) &&
		isStringArray(entry.loaded) &&
		(entry.ran === undefined || isStringArray(entry.ran)) &&
		hasEntryFlags(entry) &&
		fileName === fileNameOf(String(entry.hash), entry.isWide === true)
	);
}

/** The valid entries of a test, newest first. A damaged entry is absent. */
export function readEntries(store: string, testFile: string): StoredEntry[] {
	const directory = testDirectoryOf(store, testFile);
	const names = valueOrUndefined(() => readdirSync(directory)) ?? [];
	const found: StoredEntry[] = [];
	for (const name of names.filter((item) => item.endsWith(".json"))) {
		const full = path.join(directory, name);
		const modified = valueOrUndefined(() => statSync(full).mtimeMs);
		const text = readTextOrUndefined(full);
		const parsed =
			text === undefined ? undefined : parseJsonOrUndefined(text);
		if (modified !== undefined && isEntry(parsed, testFile, name)) {
			found.push({ entry: parsed, modified });
		}
	}
	return found.sort((left, right) => right.modified - left.modified);
}

/** Removes all but the newest entries of one test directory. */
function keepNewest(directory: string): void {
	const names = (valueOrUndefined(() => readdirSync(directory)) ?? []).filter(
		(name) => name.endsWith(".json")
	);
	const ordered = names
		.map((name) => ({
			name,
			modified:
				valueOrUndefined(
					() => statSync(path.join(directory, name)).mtimeMs
				) ?? 0,
		}))
		.sort((left, right) => right.modified - left.modified);
	const surplus = [
		...ordered
			.filter(({ name }) => name.endsWith(WIDE_SUFFIX))
			.slice(WIDE_ENTRIES_KEPT),
		...ordered
			.filter(({ name }) => !name.endsWith(WIDE_SUFFIX))
			.slice(ENTRIES_KEPT),
	];
	for (const old of surplus) {
		attempt(() => {
			unlinkSync(path.join(directory, old.name));
		});
	}
}

/** Writes one entry atomically, then keeps the newest few. Errors are ignored. */
export function writeEntry(store: string, entry: Entry, now: number): void {
	const directory = testDirectoryOf(store, entry.test);
	const isMade = attempt(() => {
		mkdirSync(directory, { recursive: true });
	});
	if (!isMade) return;
	const target = path.join(directory, fileNameOf(entry.hash, entry.isWide));
	const temporary = path.join(directory, `${entry.hash}.${randomUUID()}.tmp`);
	const isWritten = attempt(() => {
		writeFileSync(temporary, JSON.stringify(entry), { flag: "wx" });
		renameSync(temporary, target);
	});
	if (!isWritten) {
		attempt(() => {
			unlinkSync(temporary);
		});
		return;
	}
	touchDirectory(directory, now);
	keepNewest(directory);
}

/** Removes the temporary files with this prefix that a killed run left in a directory more than a day ago. */
export function removeLeftovers(
	directory: string,
	prefix: string,
	now: number
): void {
	const names = valueOrUndefined(() => readdirSync(directory)) ?? [];
	const leftovers = names.filter(
		(name) => name.startsWith(prefix) && name.endsWith(".tmp")
	);
	for (const name of leftovers) {
		const full = path.join(directory, name);
		const modified = valueOrUndefined(() => statSync(full).mtimeMs);
		if (modified === undefined || now - modified < DAY_MS) continue;
		attempt(() => {
			unlinkSync(full);
		});
	}
}

/**
 * Removes test directories untouched for 30 days, and the leftovers of killed runs in the others.
 * At most once a day.
 */
export function prune(store: string, now: number): void {
	const marker = path.join(store, PRUNE_MARKER);
	const lastPrune = valueOrUndefined(() => statSync(marker).mtimeMs);
	if (lastPrune !== undefined && now - lastPrune < PRUNE_INTERVAL_MS) return;
	const names = valueOrUndefined(() => readdirSync(store)) ?? [];
	for (const name of names.filter((item) => HASH_PATTERN.test(item))) {
		const full = path.join(store, name);
		const modified = valueOrUndefined(() => statSync(full).mtimeMs);
		if (modified !== undefined && now - modified > PRUNE_AGE_MS) {
			attempt(() => {
				rmSync(full, { recursive: true, force: true });
			});
		} else removeLeftovers(full, "", now);
	}
	attempt(() => {
		writeFileSync(marker, "");
	});
}
