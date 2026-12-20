/**
 * The state of a whole git checkout, as the pass record hashes it. A test that reads
 * files by itself has inputs that no graph shows; when every file of the checkout is
 * the same as when the test passed, those inputs are the same too. Each tracked file
 * counts by its blob, each untracked file by the hash of its content on disk, and a
 * deleted file as absent. A file that git ignores does not count.
 */
import { spawnSync } from "node:child_process";
import { lstatSync, readlinkSync } from "node:fs";
import path from "node:path";

import { sha256Fields, valueOrUndefined } from "./shared.ts";

/** The output of `git ls-files` in a large checkout is above spawnSync's default 1 MB. */
const GIT_MAX_BUFFER = 268_435_456;
const INDEX_LINE = /^(\d{6}) ([0-9a-f]+) (\d)\t([\s\S]*)$/;
const REGULAR_MODE = "100644";
const EXECUTABLE_MODE = "100755";
const SYMLINK_MODE = "120000";
const EXECUTABLE_BITS = 0o111;
const ABSENT = "absent";

export type RepositoryState = {
	/** One digest over every covered file: its path, mode, whether it is tracked, and its blob. */
	digest: string;
	/** The covered files, repository-relative POSIX paths, sorted. */
	files: string[];
};

type Field = { mode: string; tracked: boolean; blob: string };
/** A path that git lists as changed, or as untracked. `mode` is the index mode of a tracked path. */
type Candidate = { file: string; tracked: boolean; mode?: string };
type Status =
	| { kind: "absent" }
	| { kind: "link" }
	| { kind: "file"; mode: string };

/** The stdout of git in `cwd`, or undefined when git fails or cannot start. */
function git(
	cwd: string,
	args: readonly string[],
	input?: string
): string | undefined {
	const gitBinary = Bun.which("git") ?? "/usr/bin/git";
	const result = spawnSync(gitBinary, [...args], {
		cwd,
		input,
		encoding: "utf8",
		maxBuffer: GIT_MAX_BUFFER,
	});
	if (result.status !== 0 || result.error !== undefined) return undefined;
	return result.stdout;
}

/** The NUL-separated items of a git listing, or undefined when git fails. */
function listingOf(
	repositoryRoot: string,
	args: readonly string[]
): string[] | undefined {
	const stdout = git(repositoryRoot, args);
	if (stdout === undefined) return undefined;
	return stdout.split("\0").filter((item) => item !== "");
}

/** Path -> index mode and blob, from `ls-files -s`. Undefined on a conflict (a stage other than 0). */
function indexOf(
	repositoryRoot: string
): Map<string, { mode: string; blob: string }> | undefined {
	const items = listingOf(repositoryRoot, ["ls-files", "-s", "-z"]);
	if (items === undefined) return undefined;
	const index = new Map<string, { mode: string; blob: string }>();
	for (const item of items) {
		const match = INDEX_LINE.exec(item);
		if (match?.[3] !== "0") return undefined;
		index.set(match[4], { mode: match[1], blob: match[2] });
	}
	return index;
}

/** What a path is on disk now. Undefined for a path that cannot be hashed: a new line in its name, or a directory. */
function statusOf(repositoryRoot: string, file: string): Status | undefined {
	if (file.includes("\n")) return undefined;
	const stats = valueOrUndefined(() =>
		lstatSync(path.join(repositoryRoot, file))
	);
	if (stats === undefined) return { kind: "absent" };
	if (stats.isSymbolicLink()) return { kind: "link" };
	if (!stats.isFile()) return undefined;
	const isExecutable = (stats.mode & EXECUTABLE_BITS) !== 0;
	return {
		kind: "file",
		mode: isExecutable ? EXECUTABLE_MODE : REGULAR_MODE,
	};
}

/** The blob id of a symbolic link: the hash of its target text, as git stores it. */
function linkBlobOf(repositoryRoot: string, file: string): string | undefined {
	const target = valueOrUndefined(() =>
		readlinkSync(path.join(repositoryRoot, file))
	);
	if (target === undefined) return undefined;
	const blob = git(
		repositoryRoot,
		["hash-object", "--no-filters", "--stdin"],
		target
	)?.trim();
	return blob === undefined || blob === "" ? undefined : blob;
}

/** Hashes each path's content in one git call: the blob ids, in the order given. */
function blobsOf(
	repositoryRoot: string,
	paths: readonly string[]
): string[] | undefined {
	if (paths.length === 0) return [];
	const stdout = git(
		repositoryRoot,
		["hash-object", "--no-filters", "--stdin-paths"],
		`${paths.join("\n")}\n`
	);
	const blobs = stdout?.split("\n").filter((line) => line !== "");
	return blobs !== undefined && blobs.length === paths.length
		? blobs
		: undefined;
}

/** The field of a candidate that is gone or a link. Undefined when it cannot be hashed. */
function fieldOfGoneOrLink(
	repositoryRoot: string,
	candidate: Candidate,
	status: Status
): Field | undefined {
	const { file, tracked, mode } = candidate;
	if (status.kind === "absent") {
		return { mode: mode ?? REGULAR_MODE, tracked, blob: ABSENT };
	}
	const blob = linkBlobOf(repositoryRoot, file);
	return blob === undefined
		? undefined
		: { mode: SYMLINK_MODE, tracked, blob };
}

/**
 * Adds the fields of the candidates that the disk changed: a regular file is hashed in one
 * call, with the mode it has on disk. False when a candidate cannot be hashed.
 */
function changedFieldsOf(
	repositoryRoot: string,
	candidates: readonly Candidate[],
	fields: Map<string, Field>
): boolean {
	const regular: { candidate: Candidate; mode: string }[] = [];
	for (const candidate of candidates) {
		const status = statusOf(repositoryRoot, candidate.file);
		if (status === undefined) return false;
		if (status.kind === "file") {
			regular.push({ candidate, mode: status.mode });
			continue;
		}
		const field = fieldOfGoneOrLink(repositoryRoot, candidate, status);
		if (field === undefined) return false;
		fields.set(candidate.file, field);
	}
	const blobs = blobsOf(
		repositoryRoot,
		regular.map(({ candidate }) => candidate.file)
	);
	if (blobs === undefined) return false;
	regular.forEach(({ candidate, mode }, index) => {
		fields.set(candidate.file, {
			mode,
			tracked: candidate.tracked,
			blob: blobs[index],
		});
	});
	return true;
}

/** The candidates of a checkout: the tracked files that changed, and the untracked ones. */
function candidatesOf(
	index: ReadonlyMap<string, { mode: string; blob: string }>,
	changed: ReadonlySet<string>,
	untracked: readonly string[]
): Candidate[] {
	const candidates: Candidate[] = [];
	for (const file of changed) {
		const mode = index.get(file)?.mode;
		candidates.push(
			mode === undefined
				? { file, tracked: true }
				: { file, tracked: true, mode }
		);
	}
	for (const file of untracked) {
		candidates.push({ file, tracked: false });
	}
	return candidates;
}

/**
 * The state of the checkout at `repositoryRoot`, read now. Undefined when git fails or
 * cannot start, when a path has a merge conflict, or when a path cannot be hashed.
 */
export function repositoryStateOf(
	repositoryRoot: string
): RepositoryState | undefined {
	const index = indexOf(repositoryRoot);
	const dirty = listingOf(repositoryRoot, [
		"diff-files",
		"--name-only",
		"-z",
	]);
	const untracked = listingOf(repositoryRoot, [
		"ls-files",
		"--others",
		"--exclude-standard",
		"-z",
	]);
	if (index === undefined || dirty === undefined || untracked === undefined) {
		return undefined;
	}
	const changed = new Set(dirty);
	const fields = new Map<string, Field>();
	for (const [file, entry] of index) {
		if (!changed.has(file)) {
			fields.set(file, {
				mode: entry.mode,
				tracked: true,
				blob: entry.blob,
			});
		}
	}
	const candidates = candidatesOf(index, changed, untracked);
	if (!changedFieldsOf(repositoryRoot, candidates, fields)) return undefined;
	const files = [...fields.keys()].sort();
	const flat = [String(files.length)];
	for (const file of files) {
		const field = fields.get(file)!;
		flat.push(file, field.mode, field.tracked ? "1" : "0", field.blob);
	}
	return { digest: sha256Fields(flat), files };
}

/**
 * True when one of the files has a change time after `takenAt` (whole milliseconds).
 * A file that is gone is not a change here: the digests show its absence.
 */
export function changedAfter(
	repositoryRoot: string,
	files: readonly string[],
	takenAt: number
): boolean {
	return files.some((file) => {
		const stats = valueOrUndefined(() =>
			lstatSync(path.join(repositoryRoot, file))
		);
		return stats !== undefined && Math.floor(stats.ctimeMs) > takenAt;
	});
}
