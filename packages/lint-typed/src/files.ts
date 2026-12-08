import { relative, resolve } from "node:path";

/**
 * Which files the runner lints: the ignore globs that apply to every package,
 * the selection the command-line paths make, and the matching of globs to files.
 * The package configs say what they lint (config.ts); this module decides which
 * of those files a run keeps, once, before any rule is resolved.
 */
import { err, ok, type Result } from "neverthrow";

/** Ignored for every package: declaration files and generated configs. */
const GLOBAL_IGNORES = ["**/*.d.ts", "**/vite.config.ts"];

/** The paths a command line selects that match no linted file. */
type Unselected = { path: string };

/** Whether `file` (repo-relative) matches any of `globs`. */
function matchesAny(file: string, globs: string[]): boolean {
	return globs.some((glob) => new Bun.Glob(glob).match(file));
}

/** Whether `file` (repo-relative) is ignored by the global or the given globs. */
export function isIgnored(file: string, ignores: string[]): boolean {
	return matchesAny(file, [...GLOBAL_IGNORES, ...ignores]);
}

/** Whether repo-relative `file` is `prefix` itself or lies under it. The empty
 *  prefix (the repo root) lies over every file. */
function isUnder(file: string, prefix: string): boolean {
	return prefix === "" || file === prefix || file.startsWith(`${prefix}/`);
}

/**
 * The files the command-line paths select, from `files` (repo-relative). No
 * path selects every file. Each path is read as the user typed it, relative to
 * `cwd`, so `./x`, an absolute path and a trailing slash all mean the same. A
 * path that selects no file is an error naming it as typed.
 */
export function selectFiles(
	files: string[],
	paths: string[],
	root: string,
	cwd: string
): Result<string[], Unselected> {
	if (paths.length === 0) return ok(files);
	const selected = new Set<string>();
	for (const given of paths) {
		const prefix = relative(root, resolve(cwd, given));
		const matches = files.filter((file) => isUnder(file, prefix));
		if (matches.length === 0) return err({ path: given });
		for (const match of matches) selected.add(match);
	}
	return ok([...selected].sort((left, right) => left.localeCompare(right)));
}
