// Which files a rule applies to. Every glob option is matched against the
// file's path relative to ESLint's working directory (`context.cwd`), with
// forward slashes, so `src/views/**` means the same on every machine.
import path from "node:path";

import { minimatch } from "minimatch";

// Option schemas: a list of globs, a list of names.
export const GLOB_LIST = { type: "array", items: { type: "string" } };
export const NAME_LIST = { type: "array", items: { type: "string" } };

/** The file's path relative to ESLint's working directory. */
function relativePath(context, fileName) {
	return path.relative(context.cwd, fileName).split(path.sep).join("/");
}

/** Whether the file matches one of the globs. */
export function matchesAny(context, fileName, globs) {
	const relative = relativePath(context, fileName);
	return globs.some((glob) => minimatch(relative, glob, { dot: true }));
}

/** Whether the file being linted matches one of the globs. */
export function lintsFileIn(context, globs) {
	return matchesAny(context, context.filename, globs);
}
