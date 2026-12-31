/**
 * The files that shape the tests, declared once. The planner runs the whole suite,
 * or a whole package, when one of them changes. The pass record hashes every one of
 * them, and the record-only files on top, so a record can never outlast a trigger.
 */
import { readdirSync } from "node:fs";

import { walkFiles } from "./passedFiles.ts";
import { turboConfigOf, valueOrUndefined } from "./shared.ts";

/** Root files that shape every run of every package. */
export const ROOT_TRIGGER_FILES: readonly string[] = [
	"package.json",
	"bun.lock",
	"turbo.json",
];
/** Root trees whose every file shapes every run. */
export const ROOT_TRIGGER_TREES: readonly string[] = [
	"patches",
	"packages/config-vite",
	"packages/native",
	"packages/sass-native",
];
const ROOT_TSCONFIG_PATTERN = /^tsconfig(?:\.[^/]+)?\.json$/;

/** Direct files of a package that shape its runs: a change runs the whole package. */
const PACKAGE_TRIGGER_PATTERNS: readonly RegExp[] = [
	/^package\.json$/,
	/^tsconfig(?:\.[^/]+)?\.json$/,
	/^vite\.config\./,
	/^vitest\.config\./,
	/^setup[^/]*\.[cm]?[jt]sx?$/,
];
/** Trees inside a package whose every file shapes its runs. */
export const PACKAGE_TRIGGER_TREES: readonly string[] = [
	"src/test",
	"test-stubs",
	"convex/_generated",
];
/** Files inside a package that shape its runs. */
export const PACKAGE_TRIGGER_FILES: readonly string[] = ["convex/schema.ts"];

/** Root files only the record hashes: the planner runs nothing for them by themselves. */
export const RECORD_ROOT_FILES: readonly string[] = [".npmrc"];
/** Direct files of a package only the record hashes: they shape a run, but no change runs the package for them. */
const RECORD_PACKAGE_PATTERNS: readonly RegExp[] = [
	/^bunfig\.toml$/,
	// The test wrapper starts with --no-env-file, so a checkout's .env.local reaches no test. `bun test` reads these.
	/^\.env(?:\.test(?:\.local)?)?$/,
	/^tsconfig[^/]*\.json$/,
];

/** Docs that no test reads, by name. */
const DOC_BASENAMES: ReadonlySet<string> = new Set([
	"README.md",
	"AGENTS.md",
	"CHANGELOG.md",
	".spindle.toml",
]);
/** Folders that hold instructions for coding agents, in any package. */
const AGENT_FOLDERS: ReadonlySet<string> = new Set([
	".agents",
	".claude",
	".codex",
]);
/** Root trees that hold planning docs and task specs, never read by tests. */
const DOC_TREES: readonly string[] = ["docs/spindle"];

/** True for a file that shapes no run: a change to it runs nothing and ends no record. */
export function isDocOnlyFile(relativePath: string): boolean {
	if (DOC_TREES.some((tree) => relativePath.startsWith(`${tree}/`))) {
		return true;
	}
	const folders = relativePath.split("/");
	const name = folders.pop() ?? "";
	return (
		DOC_BASENAMES.has(name) ||
		folders.some((folder) => AGENT_FOLDERS.has(folder))
	);
}

/** The patterns turbo.json lists as global dependencies: declared there once, read here. */
export function turboGlobalDependencies(repositoryRoot: string): string[] {
	const parsed = turboConfigOf(repositoryRoot) as
		| { globalDependencies?: unknown }
		| undefined;
	if (parsed === undefined) return [];
	const patterns = parsed.globalDependencies;
	return Array.isArray(patterns)
		? patterns.filter((pattern) => typeof pattern === "string")
		: [];
}

/** True when a change to a root file or tree runs the whole suite. */
export function isRootTrigger(
	relativePath: string,
	globalPatterns: readonly string[]
): boolean {
	if (
		ROOT_TRIGGER_FILES.includes(relativePath) ||
		ROOT_TSCONFIG_PATTERN.test(relativePath) ||
		globalPatterns.some((pattern) =>
			new Bun.Glob(pattern).match(relativePath)
		)
	) {
		return true;
	}
	return ROOT_TRIGGER_TREES.some((tree) =>
		relativePath.startsWith(`${tree}/`)
	);
}

/** True when a change to a file of a package (path relative to the package) runs the whole package. */
export function isPackageTrigger(relativeInPackage: string): boolean {
	return (
		PACKAGE_TRIGGER_PATTERNS.some((pattern) =>
			pattern.test(relativeInPackage)
		) ||
		PACKAGE_TRIGGER_TREES.some((tree) =>
			relativeInPackage.startsWith(`${tree}/`)
		) ||
		PACKAGE_TRIGGER_FILES.includes(relativeInPackage)
	);
}

/** True when the record hashes a direct file of a package, or of the root, named relative to it. */
export function isDirectInput(relativeName: string): boolean {
	return (
		isPackageTrigger(relativeName) ||
		RECORD_PACKAGE_PATTERNS.some((pattern) => pattern.test(relativeName))
	);
}

/** Every root file and tree that shapes every run: the triggers, the record-only files, the turbo globals. */
export function rootInputsOf(repositoryRoot: string): string[] {
	const globalPatterns = turboGlobalDependencies(repositoryRoot);
	const literal = globalPatterns.filter((pattern) => !/[*?{[]/.test(pattern));
	const found = new Set<string>([
		...ROOT_TRIGGER_FILES,
		...RECORD_ROOT_FILES,
		...literal,
	]);
	for (const file of listedDirectFiles(repositoryRoot)) {
		if (isRootTrigger(file, globalPatterns) || isDirectInput(file)) {
			found.add(file);
		}
	}
	for (const tree of ROOT_TRIGGER_TREES) {
		for (const file of walkFiles(repositoryRoot, tree)) found.add(file);
	}
	for (const pattern of globalPatterns) {
		const matches = new Bun.Glob(pattern).scanSync({
			cwd: repositoryRoot,
			onlyFiles: true,
			dot: true,
		});
		for (const file of matches) found.add(file);
	}
	return [...found];
}

/** The names of the files directly inside the repository root. */
function listedDirectFiles(repositoryRoot: string): string[] {
	const entries =
		valueOrUndefined(() =>
			readdirSync(repositoryRoot, { withFileTypes: true })
		) ?? [];
	return entries
		.filter((entry) => entry.isFile() || entry.isSymbolicLink())
		.map((entry) => entry.name);
}
