/* oxlint-disable max-lines -- the planner and its git-change collector are one cohesive module, and the file was already over the limit at HEAD */
/**
 * Conservative transitive affected test planner and git-change collector.
 */
import { existsSync, statSync, readdirSync } from "node:fs";
import path from "node:path";

import { Result } from "neverthrow";

import {
	attributedDependencyChange,
	LOCKFILE,
	type TextReader,
} from "./dependencyChanges.ts";
import {
	buildGraph,
	CODE_EXTENSIONS,
	SKIPPED_DIRECTORIES,
	type ImportGraph,
	SCRIPTS_DIRECTORY,
	STYLE_EXTENSIONS,
	extractDependencies,
} from "./graph.ts";
import {
	createFileReader,
	factsOf,
	type FileReader,
	ownerOf,
	walkFiles,
} from "./passedFiles.ts";
import { readsFiles } from "./passedScan.ts";
import { configClosureOf } from "./passedShaping.ts";
import {
	isPackageTrigger,
	isRootTrigger,
	turboGlobalDependencies,
} from "./shapingInputs.ts";
import {
	gitStdout,
	readTextOrUndefined,
	toPosix,
	TEST_FILE_PATTERN,
} from "./shared.ts";
import { discoverWorkspaces, type WorkspacePackage } from "./workspaces.ts";

export type PackageTestPlan =
	| {
			pkgDir: string;
			pkgName: string;
			mode: "full";
			reason: string;
			files: [];
	  }
	| {
			pkgDir: string;
			pkgName: string;
			mode: "files";
			reason: string;
			files: string[];
	  };

export type AffectedTestPlan =
	| {
			mode: "fallback-all";
			reason: string;
			packages: PackageTestPlan[];
			untrustedPackageDirs: string[];
			scriptTests: string[];
	  }
	| {
			mode: "planned";
			packages: PackageTestPlan[];
			untrustedPackageDirs: string[];
			scriptTests: string[];
	  };

/** The planner's walk skips the shared list and the vitest report directory. */
const PLAN_SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set([
	...SKIPPED_DIRECTORIES,
	".vitest-reports",
]);

function isDocOnlyFile(relativePath: string): boolean {
	const base = path.posix.basename(relativePath);
	return (
		base === "README.md" || base === "AGENTS.md" || base === "CHANGELOG.md"
	);
}

function collectTransitiveDownstream(
	seedNames: Set<string>,
	workspaces: WorkspacePackage[]
): Set<string> {
	const result = new Set(seedNames);
	let hasChanged = true;
	while (hasChanged) {
		hasChanged = false;
		for (const ws of workspaces) {
			if (result.has(ws.name)) continue;
			const doesDependOnSeed = [...ws.workspaceDeps].some((dependency) =>
				result.has(dependency)
			);
			if (doesDependOnSeed) {
				result.add(ws.name);
				hasChanged = true;
			}
		}
	}
	return result;
}

function classifyChangedFile(
	changed: string,
	workspaces: WorkspacePackage[],
	dependents: Map<string, Set<string>>
): {
	fullPkg?: WorkspacePackage;
	reason?: string;
	seed?: string;
	isTrusted?: boolean;
} {
	if (isDocOnlyFile(changed)) return {};
	const owner = ownerOf(changed, workspaces);
	if (owner === undefined) return {};
	const relativeInPackage = changed.slice(owner.dir.length + 1);
	if (isPackageTrigger(relativeInPackage)) {
		return {
			fullPkg: owner,
			reason: `package config/setup changed (${changed})`,
		};
	}
	const extension = path.posix.extname(changed);
	const isCodeOrStyle =
		CODE_EXTENSIONS.has(extension) || STYLE_EXTENSIONS.has(extension);
	if (!isCodeOrStyle && (dependents.get(changed)?.size ?? 0) === 0) {
		// No code imports this asset, so no record hash covers it: its package runs every candidate.
		return {
			fullPkg: owner,
			reason: `untracked asset changed (${changed})`,
			isTrusted: false,
		};
	}
	return { seed: changed };
}

/** Packages downstream of an untrusted one: their records cannot vouch for them either. */
function addUntrustedDownstream(
	untrustedNames: Set<string>,
	workspaces: WorkspacePackage[],
	untrustedDirectories: Set<string>
): void {
	if (untrustedNames.size === 0) return;
	const downstream = collectTransitiveDownstream(untrustedNames, workspaces);
	for (const ws of workspaces) {
		if (downstream.has(ws.name)) untrustedDirectories.add(ws.dir);
	}
}

function addDownstreamFullPackages(
	fullPackageNames: Set<string>,
	workspaces: WorkspacePackage[],
	fullPackages: Map<string, string>
): void {
	if (fullPackageNames.size === 0) return;
	const downstream = collectTransitiveDownstream(
		fullPackageNames,
		workspaces
	);
	for (const ws of workspaces) {
		if (downstream.has(ws.name) && !fullPackages.has(ws.dir)) {
			fullPackages.set(ws.dir, "upstream workspace package changed");
		}
	}
}

function classifyChanges(
	touched: {
		changedFiles: string[];
		deletedFiles: string[];
		/** The workspaces whose installed packages changed. */
		dependencyDirectories: readonly string[];
	},
	workspaces: WorkspacePackage[],
	dependents: Map<string, Set<string>>
): {
	fullPackages: Map<string, string>;
	bfsSeeds: string[];
	untrustedDirectories: Set<string>;
} {
	const fullPackages = new Map<string, string>();
	const fullPackageNames = new Set<string>();
	const untrustedDirectories = new Set<string>();
	const untrustedNames = new Set<string>();
	const bfsSeeds: string[] = [];

	const reinstalled = workspaces.filter((ws) =>
		touched.dependencyDirectories.includes(ws.dir)
	);
	for (const ws of reinstalled) {
		fullPackages.set(ws.dir, `installed packages changed (${LOCKFILE})`);
		fullPackageNames.add(ws.name);
	}

	for (const deleted of touched.deletedFiles) {
		const owner = ownerOf(deleted, workspaces);
		if (owner !== undefined && !isDocOnlyFile(deleted)) {
			fullPackages.set(owner.dir, `deleted file (${deleted})`);
			fullPackageNames.add(owner.name);
		}
	}

	for (const changed of touched.changedFiles) {
		const hit = classifyChangedFile(changed, workspaces, dependents);
		if (hit.fullPkg !== undefined && hit.reason !== undefined) {
			fullPackages.set(hit.fullPkg.dir, hit.reason);
			fullPackageNames.add(hit.fullPkg.name);
			if (hit.isTrusted === false) {
				untrustedDirectories.add(hit.fullPkg.dir);
				untrustedNames.add(hit.fullPkg.name);
			}
		} else if (hit.seed !== undefined) {
			bfsSeeds.push(hit.seed);
		}
	}

	addDownstreamFullPackages(fullPackageNames, workspaces, fullPackages);
	addUntrustedDownstream(untrustedNames, workspaces, untrustedDirectories);
	return { fullPackages, bfsSeeds, untrustedDirectories };
}

function recordTestHit(
	file: string,
	workspaces: WorkspacePackage[],
	packageFiles: Map<string, Set<string>>
): void {
	if (!TEST_FILE_PATTERN.test(file)) return;
	const owner = ownerOf(file, workspaces);
	const key =
		owner?.dir ??
		(file.startsWith(`${SCRIPTS_DIRECTORY}/`)
			? SCRIPTS_DIRECTORY
			: undefined);
	if (key === undefined) return;
	let set = packageFiles.get(key);
	if (set === undefined) {
		set = new Set();
		packageFiles.set(key, set);
	}
	set.add(file);
}

function walkDependents(
	seed: string,
	dependents: Map<string, Set<string>>
): string[] {
	const visited = new Set<string>([seed]);
	const queue = [seed];
	for (const current of queue) {
		const importers = dependents.get(current) ?? [];
		for (const importer of importers) {
			if (!visited.has(importer)) {
				visited.add(importer);
				queue.push(importer);
			}
		}
	}
	return queue;
}

function recordKeptTests(
	walked: string[],
	workspaces: WorkspacePackage[],
	packageFiles: Map<string, Set<string>>
): void {
	for (const file of walked) recordTestHit(file, workspaces, packageFiles);
}

/**
 * Each changed file walks the precise dependents. A changed barrel, and a
 * changed file that the precise walk reaches no test through, also walk the
 * fallback graph, where a named import of a barrel reaches the whole barrel.
 * Returns repository-relative test files per package directory.
 */
function collectReachableTests(
	bfsSeeds: string[],
	workspaces: WorkspacePackage[],
	graph: ImportGraph
): Map<string, Set<string>> {
	const packageFiles = new Map<string, Set<string>>();
	for (const seed of bfsSeeds) {
		const precise = walkDependents(seed, graph.dependents);
		const isTestReached = precise.some((file) =>
			TEST_FILE_PATTERN.test(file)
		);
		recordKeptTests(precise, workspaces, packageFiles);
		if (graph.barrels.has(seed) || !isTestReached) {
			const fallback = walkDependents(seed, graph.fallbackDependents);
			recordKeptTests(fallback, workspaces, packageFiles);
		}
	}
	return packageFiles;
}

/** True when a script's import names the package by name or reaches a file under one of its folders. */
function importsPackage(
	file: string,
	specifier: string,
	names: readonly string[],
	directories: ReadonlySet<string>
): boolean {
	if (
		names.some(
			(name) => specifier === name || specifier.startsWith(`${name}/`)
		)
	) {
		return true;
	}
	if (!specifier.startsWith(".")) return false;
	const target = path.posix.normalize(
		path.posix.join(path.posix.dirname(file), specifier)
	);
	return [...directories].some(
		(directory) =>
			target === directory || target.startsWith(`${directory}/`)
	);
}

/**
 * The code files of `scripts/` that import one of the packages. A package that
 * changed as a whole, or lost a file, can break them, and no other check runs
 * them: their tests are seeds of the walk.
 */
function scriptFilesImporting(
	repositoryRoot: string,
	packageDirectories: ReadonlySet<string>,
	workspaces: WorkspacePackage[]
): string[] {
	if (packageDirectories.size === 0) return [];
	const names = workspaces
		.filter((ws) => packageDirectories.has(ws.dir))
		.map((ws) => ws.name);
	return walkFiles(repositoryRoot, SCRIPTS_DIRECTORY).filter((file) => {
		const extension = path.posix.extname(file);
		if (!CODE_EXTENSIONS.has(extension)) return false;
		const source =
			readTextOrUndefined(path.join(repositoryRoot, file)) ?? "";
		return extractDependencies(source, extension).specifiers.some(
			(specifier) =>
				importsPackage(file, specifier, names, packageDirectories)
		);
	});
}

/** Every test file under a directory, repository-relative. Missing directories give none. */
function listTestFiles(repositoryRoot: string, directory: string): string[] {
	return walkFiles(repositoryRoot, directory, PLAN_SKIPPED_DIRECTORIES)
		.filter((file) => TEST_FILE_PATTERN.test(file))
		.sort((left, right) => left.localeCompare(right));
}

function relativeToPackage(file: string, directory: string): string {
	return file.slice(directory.length + 1);
}

function buildPackagePlans(
	repositoryRoot: string,
	workspaces: WorkspacePackage[],
	fullPackages: Map<string, string>,
	packageFiles: Map<string, Set<string>>
): PackageTestPlan[] {
	const plans: PackageTestPlan[] = [];
	for (const ws of workspaces) {
		if (ws.testScript === undefined) continue;
		const fullReason = fullPackages.get(ws.dir);
		if (fullReason !== undefined && !ws.supportsFileArgs) {
			plans.push({
				pkgDir: ws.dir,
				pkgName: ws.name,
				mode: "full",
				reason: fullReason,
				files: [],
			});
			continue;
		}
		if (fullReason !== undefined) {
			// Every test file of the package is a candidate; the pass record decides which run.
			plans.push({
				pkgDir: ws.dir,
				pkgName: ws.name,
				mode: "files",
				reason: fullReason,
				files: listTestFiles(repositoryRoot, ws.dir).map((file) =>
					relativeToPackage(file, ws.dir)
				),
			});
			continue;
		}
		const matched = packageFiles.get(ws.dir);
		if (matched === undefined || matched.size === 0) continue;
		if (!ws.supportsFileArgs) {
			plans.push({
				pkgDir: ws.dir,
				pkgName: ws.name,
				mode: "full",
				reason: "package test runner runs full package suite",
				files: [],
			});
			continue;
		}
		plans.push({
			pkgDir: ws.dir,
			pkgName: ws.name,
			mode: "files",
			reason: `${matched.size} transitively affected test file(s)`,
			files: [...matched]
				.map((file) => relativeToPackage(file, ws.dir))
				.sort((left, right) => left.localeCompare(right)),
		});
	}
	return plans;
}

/** The plan that runs every test of every package. */
function everythingPlan(
	repositoryRoot: string,
	workspaces: WorkspacePackage[],
	reason: string
): AffectedTestPlan {
	const everyPackage = new Map(workspaces.map((ws) => [ws.dir, reason]));
	return {
		mode: "fallback-all",
		reason,
		packages: buildPackagePlans(
			repositoryRoot,
			workspaces,
			everyPackage,
			new Map()
		),
		untrustedPackageDirs: [],
		scriptTests: listTestFiles(repositoryRoot, SCRIPTS_DIRECTORY),
	};
}

export function planAffectedTests(options: {
	repoRoot: string;
	changedFiles: string[];
	deletedFiles: string[];
	workspaces?: WorkspacePackage[];
	graph?: ImportGraph;
	/** Reads a file as it was at the base. Without it, a dependency change runs every package. */
	readBase?: TextReader;
}): AffectedTestPlan {
	const workspaces =
		options.workspaces ?? discoverWorkspaces(options.repoRoot);
	const changedFiles = options.changedFiles.map((file) => toPosix(file));
	const deletedFiles = options.deletedFiles.map((file) => toPosix(file));
	const allTouched = [...changedFiles, ...deletedFiles];
	const hasScriptsChanged = allTouched.some(
		(file) => file === "scripts" || file.startsWith("scripts/")
	);

	const globalPatterns = turboGlobalDependencies(options.repoRoot);
	const dependencyChange = attributedDependencyChange(
		options.repoRoot,
		allTouched,
		options.readBase
	);
	const rootTrigger = allTouched.find(
		(file) =>
			isRootTrigger(file, globalPatterns) &&
			dependencyChange?.files.has(file) !== true
	);
	if (rootTrigger !== undefined) {
		const reason = `root/shared infrastructure changed (${rootTrigger})`;
		return everythingPlan(options.repoRoot, workspaces, reason);
	}

	const graph = options.graph ?? buildGraph(options.repoRoot, workspaces);
	const { fullPackages, bfsSeeds, untrustedDirectories } = classifyChanges(
		{
			changedFiles,
			deletedFiles,
			dependencyDirectories: dependencyChange?.directories ?? [],
		},
		workspaces,
		graph.dependents
	);
	// One reader for both steps: they run in this one synchronous call, so the files cannot change between them.
	const reader = planReaderOf(options.repoRoot, graph, workspaces);
	markConfigClosureChanges(
		{ workspaces, reader },
		[...changedFiles, ...deletedFiles],
		fullPackages
	);
	bfsSeeds.push(
		...scriptFilesImporting(
			options.repoRoot,
			new Set(fullPackages.keys()),
			workspaces
		)
	);
	const packageFiles = collectReachableTests(bfsSeeds, workspaces, graph);
	addFileReadingTests(
		{ repositoryRoot: options.repoRoot, graph, workspaces, reader },
		allTouched,
		fullPackages,
		packageFiles
	);

	return {
		mode: "planned",
		packages: buildPackagePlans(
			options.repoRoot,
			workspaces,
			fullPackages,
			packageFiles
		),
		untrustedPackageDirs: [...untrustedDirectories].sort(),
		scriptTests: hasScriptsChanged
			? listTestFiles(options.repoRoot, SCRIPTS_DIRECTORY)
			: [...(packageFiles.get(SCRIPTS_DIRECTORY) ?? [])].sort(),
	};
}

/** A test that lists directories reads files whose names it does not spell out: it is a candidate for every change. */
const LISTS_BY_CALL = /\b(?:readdir\w*|opendir\w*|Glob|ls-files)\b/;
const LISTS_BY_GLOB = /(?<!\bmeta\.)\bglob(?:Sync)?\(/;
const GLOB_PACKAGE = /["'](?:glob|fast-glob|tinyglobby|globby)["']/;

function listsDirectories(text: string): boolean {
	return (
		LISTS_BY_CALL.test(text) ||
		LISTS_BY_GLOB.test(text) ||
		GLOB_PACKAGE.test(text)
	);
}

/**
 * Adds the tests of each package that read files or run processes, by themselves or in a
 * file they import directly, to the candidates of that package. Such a test is a candidate when a changed file of its package
 * has its name in the test or in a file the test imports directly, or when the test lists
 * directories. Its inputs are not in the graph, so its record holds the whole repository.
 */
function addFileReadingTests(
	scope: {
		repositoryRoot: string;
		graph: ImportGraph;
		workspaces: WorkspacePackage[];
		reader: FileReader;
	},
	touched: string[],
	fullPackages: Map<string, string>,
	packageFiles: Map<string, Set<string>>
): void {
	const { repositoryRoot, graph, workspaces, reader } = scope;
	for (const ws of workspaces) {
		if (ws.testScript === undefined || fullPackages.has(ws.dir)) continue;
		const isCandidate = fileReadingRule(
			touched,
			(file) => ownerOf(file, workspaces)?.dir === ws.dir,
			{ directory: ws.dir, folders: foldersIn(repositoryRoot, ws.dir) }
		);
		const found = listTestFiles(repositoryRoot, ws.dir).filter((testFile) =>
			isCandidate(sourcesOf(reader, graph, testFile))
		);
		if (found.length > 0) {
			packageFiles.set(
				ws.dir,
				new Set([...(packageFiles.get(ws.dir) ?? []), ...found])
			);
		}
	}
	const scriptTests = listTestFiles(repositoryRoot, SCRIPTS_DIRECTORY).filter(
		(testFile) =>
			isRepositoryReadingCandidate(
				sourcesOf(reader, graph, testFile),
				touched
			)
	);
	if (scriptTests.length > 0) {
		packageFiles.set(
			SCRIPTS_DIRECTORY,
			new Set([
				...(packageFiles.get(SCRIPTS_DIRECTORY) ?? []),
				...scriptTests,
			])
		);
	}
}

type ReadSource = { file: string; text: string; isReader: boolean };

/** A changed file that is no code, or a tool's config: a test of another package reads it by its name. */
function isConfigLike(file: string): boolean {
	return (
		!CODE_EXTENSIONS.has(path.posix.extname(file)) ||
		/\.config\.[cm]?[jt]s$/.test(file)
	);
}

/**
 * Which tests of a package that read files are candidates for the touched files. A file of
 * the package counts by its name or by a directory listing. A file elsewhere counts when the
 * test lists the tree that it is in, or names it and it is a config.
 */
function fileReadingRule(
	touched: string[],
	isOwn: (file: string) => boolean,
	home: PackageFolders
): (sources: readonly ReadSource[]) => boolean {
	const own = touched.filter((file) => isOwn(file));
	const elsewhere = touched.filter((file) => !isOwn(file));
	const ownNames = own.map((file) => path.posix.basename(file));
	const configNames = elsewhere
		.filter((file) => isConfigLike(file))
		.map((file) => path.posix.basename(file));
	const trees = treesOf(elsewhere);
	return (sources) =>
		namesOneOf(sources, ownNames) ||
		listsOwnTree(sources, own, home) ||
		namesOneOf(sources, configNames) ||
		listsOneOf(sources, trees) ||
		listsByPattern(sources, elsewhere);
}

/** True when one of the sources reads files by itself, and one of them holds one of the names. */
function namesOneOf(
	sources: readonly ReadSource[],
	names: readonly string[]
): boolean {
	return (
		sources.some((source) => source.isReader) &&
		names.some((name) => sources.some(({ text }) => text.includes(name)))
	);
}

/** A test and the files that it imports directly: each text, and whether it reads files by itself. */
function sourcesOf(
	reader: FileReader,
	graph: ImportGraph,
	testFile: string
): ReadSource[] {
	const files = [testFile, ...(graph.dependencies.get(testFile) ?? [])];
	return files.map((file) => {
		const facts = factsOf(reader, file);
		return {
			file,
			text: facts?.source ?? "",
			isReader: facts?.scan !== undefined && readsFiles(facts.scan),
		};
	});
}

/** Every folder above the files. */
function treesOf(files: string[]): Set<string> {
	const trees = new Set<string>();
	for (const file of files) {
		const folders = file.split("/").slice(0, -1);
		for (let depth = 1; depth <= folders.length; depth += 1) {
			trees.add(folders.slice(0, depth).join("/"));
		}
	}
	return trees;
}

const QUOTED_PATH = /["'`](?:\.{1,2}\/)*([^"'`\n]+?)\/?["'`]/g;

function listersIn(sources: readonly ReadSource[]): ReadSource[] {
	return sources.filter(
		({ text, isReader }) => isReader && listsDirectories(text)
	);
}

/** Whose paths count: every source when the test itself lists, else the listing helpers only. */
function namersOf(
	sources: readonly ReadSource[],
	listers: readonly ReadSource[]
): readonly ReadSource[] {
	// The first source is the test itself.
	return listers.some((source) => source === sources[0]) ? sources : listers;
}

function quotedPathsIn(sources: readonly ReadSource[]): string[] {
	return sources.flatMap(({ text }) =>
		[...text.matchAll(QUOTED_PATH)].map(([, quoted]) => quoted)
	);
}

/**
 * True when the test lists directories and one of the trees is written out in its sources,
 * or when a helper both lists directories and writes one out. A tree that only the test
 * names, next to a helper that lists others, is a path in an assertion.
 */
function listsOneOf(
	sources: readonly ReadSource[],
	trees: ReadonlySet<string>
): boolean {
	return quotedPathsIn(namersOf(sources, listersIn(sources))).some((quoted) =>
		trees.has(quoted)
	);
}

/**
 * True when a script test, or a file it imports directly, reads files by itself and names
 * a changed file with each folder of its path, or when the test itself lists directories
 * and names the folders of one. Scripts read files of the whole repository, so the bare
 * file name would match far too much.
 */
function isRepositoryReadingCandidate(
	sources: readonly ReadSource[],
	touched: string[]
): boolean {
	return sources.some(({ text, isReader }, index) => {
		const isLister = index === 0 && listsDirectories(text);
		return (
			isReader &&
			touched.some((file) => {
				const folders = file.split("/");
				const name = folders.pop() ?? "";
				return (
					folders.every((folder) => text.includes(folder)) &&
					(text.includes(name) || (isLister && folders.length > 0))
				);
			})
		);
	});
}

const WILDCARD = /[*?{[]/;
const SPACE = /\s/;
/** Some text of a file name, or a wildcard over folders. A lone `*` is an operator or the end of a comment. */
const NAMES_FILES = /\w{2}|\*\*/;

function isFilePattern(quoted: string): boolean {
	return (
		WILDCARD.test(quoted) && NAMES_FILES.test(quoted) && !SPACE.test(quoted)
	);
}

/**
 * True when the test lists by a pattern that matches one of the files. A pattern that starts
 * with a wildcard, or names no folder, may be meant for any folder, so it counts for configs
 * only: `*.ts` would match every source of the repository.
 */
function listsByPattern(
	sources: readonly ReadSource[],
	files: readonly string[]
): boolean {
	const patterns = quotedPathsIn(
		namersOf(sources, listersIn(sources))
	).filter((quoted) => isFilePattern(quoted));
	return patterns.some((pattern) => {
		const glob = new Bun.Glob(pattern);
		const isAnchored = pattern.includes("/") && !/^[*!]/.test(pattern);
		return files.some(
			(file) =>
				(isAnchored || isConfigLike(file)) &&
				(glob.match(file) ||
					(!pattern.includes("/") &&
						glob.match(path.posix.basename(file))))
		);
	});
}

/** A package's directory, and the names of the folders directly in it. */
type PackageFolders = { directory: string; folders: ReadonlySet<string> };

function foldersIn(repositoryRoot: string, directory: string): Set<string> {
	const entries = Result.fromThrowable(() =>
		readdirSync(path.join(repositoryRoot, directory), {
			withFileTypes: true,
		})
	)().unwrapOr([]);
	return new Set(
		entries
			.filter(
				(entry) =>
					entry.isDirectory() &&
					!PLAN_SKIPPED_DIRECTORIES.has(entry.name)
			)
			.map((entry) => entry.name)
	);
}

/**
 * True when the test lists directories of its own package that may hold a changed file. Any
 * file of the package counts when the test itself lists. When only a helper does, and it
 * writes out folders of the package, those count, next to the folder that the helper is in.
 */
function listsOwnTree(
	sources: readonly ReadSource[],
	own: readonly string[],
	{ directory, folders }: PackageFolders
): boolean {
	const listers = listersIn(sources);
	if (own.length === 0 || listers.length === 0) return false;
	// Next to a listing in the test itself, a folder may be named only to skip it.
	if (listers.some((source) => source === sources[0])) return true;
	const named = quotedPathsIn(listers).filter((quoted) =>
		folders.has(quoted.split("/")[0])
	);
	if (named.length === 0) return true;
	const trees = [
		...named.map((folder) => `${directory}/${folder}`),
		...listers.map(({ file }) => path.posix.dirname(file)),
	];
	return (
		own.some((file) =>
			trees.some((tree) => file === tree || file.startsWith(`${tree}/`))
		) || listsOneOf(sources, treesOf([...own]))
	);
}

/** The reader that the planner's file steps share: it reads each file once per planning call. */
function planReaderOf(
	repositoryRoot: string,
	graph: ImportGraph,
	workspaces: WorkspacePackage[]
): FileReader {
	return createFileReader({
		repositoryRoot,
		dependencies: graph.dependencies,
		globDependencies: graph.globDependencies,
		workspaces,
		barrels: graph.barrels,
		broadDependencies: graph.broadDependencies,
		mockCandidates: graph.mockCandidates,
		scanCache: graph.scanCache,
	});
}

/**
 * Marks every package whose test config reaches one of the touched files: a change
 * to such a file changes every run of that package.
 */
function markConfigClosureChanges(
	scope: {
		workspaces: WorkspacePackage[];
		reader: FileReader;
	},
	touched: string[],
	fullPackages: Map<string, string>
): void {
	const { workspaces, reader } = scope;
	const owners = configClosureOwners(reader, workspaces);
	for (const ws of workspaces) {
		// A package whose config names a file that does not exist has no closure to test against.
		if (
			ws.testScript === undefined ||
			configClosureOf(reader, ws.dir) !== undefined
		) {
			continue;
		}
		const isTouched = touched.some(
			(changed) => ownerOf(changed, workspaces)?.dir === ws.dir
		);
		if (isTouched && !fullPackages.has(ws.dir)) {
			fullPackages.set(ws.dir, `test config names no file (${ws.dir})`);
		}
	}
	for (const changed of touched) {
		const directories = owners.get(changed) ?? [];
		for (const directory of directories) {
			if (!fullPackages.has(directory)) {
				fullPackages.set(
					directory,
					`test config or setup changed (${changed})`
				);
			}
		}
	}
}

/**
 * For each file that a package's test config reaches, the packages whose config
 * reaches it. Such a file changes every run of those packages.
 */
function configClosureOwners(
	reader: FileReader,
	workspaces: WorkspacePackage[]
): Map<string, Set<string>> {
	const owners = new Map<string, Set<string>>();
	for (const ws of workspaces) {
		if (ws.testScript === undefined) continue;
		const closure = configClosureOf(reader, ws.dir) ?? [];
		for (const file of closure) {
			const packages = owners.get(file) ?? new Set<string>();
			packages.add(ws.dir);
			owners.set(file, packages);
		}
	}
	return owners;
}

/**
 * The paths that a git listing names, one per NUL-terminated record: every
 * listing passes `-z`, so git prints a path with a non-ASCII letter as it is.
 */
function runGitLines(
	repositoryRoot: string,
	args: string[]
): string[] | undefined {
	const stdout = gitStdout(repositoryRoot, args);
	if (stdout === undefined) return undefined;
	return stdout.split("\0").filter((entry) => entry.length > 0);
}

function reconcileDiskExistence(
	repositoryRoot: string,
	changed: Set<string>,
	deleted: Set<string>
): void {
	const all = new Set([...changed, ...deleted]);
	changed.clear();
	deleted.clear();
	for (const file of all) {
		const abs = path.join(repositoryRoot, file);
		if (existsSync(abs) && statSync(abs).isFile()) changed.add(file);
		else deleted.add(file);
	}
}

export function collectGitChanges(
	repositoryRoot: string,
	baseReference: string
):
	| { ok: true; changedFiles: string[]; deletedFiles: string[] }
	| { ok: false; reason: string } {
	const branchChanged = runGitLines(repositoryRoot, [
		"diff",
		"--no-renames",
		"--name-only",
		"-z",
		"--diff-filter=ACMRTUXB",
		`${baseReference}...HEAD`,
	]);
	if (branchChanged === undefined) {
		return {
			ok: false,
			reason: `git diff against ${baseReference} failed`,
		};
	}

	const changed = new Set<string>([
		...branchChanged,
		...(runGitLines(repositoryRoot, [
			"diff",
			"--no-renames",
			"--name-only",
			"-z",
			"--cached",
			"--diff-filter=ACMRTUXB",
		]) ?? []),
		...(runGitLines(repositoryRoot, [
			"diff",
			"--no-renames",
			"--name-only",
			"-z",
			"--diff-filter=ACMRTUXB",
		]) ?? []),
		...(runGitLines(repositoryRoot, [
			"ls-files",
			"--others",
			"--exclude-standard",
			"-z",
		]) ?? []),
	]);
	const deleted = new Set<string>([
		...(runGitLines(repositoryRoot, [
			"diff",
			"--no-renames",
			"--name-only",
			"-z",
			"--diff-filter=D",
			`${baseReference}...HEAD`,
		]) ?? []),
		...(runGitLines(repositoryRoot, [
			"diff",
			"--no-renames",
			"--name-only",
			"-z",
			"--cached",
			"--diff-filter=D",
		]) ?? []),
		...(runGitLines(repositoryRoot, [
			"diff",
			"--no-renames",
			"--name-only",
			"-z",
			"--diff-filter=D",
		]) ?? []),
	]);

	reconcileDiskExistence(repositoryRoot, changed, deleted);
	return {
		ok: true,
		changedFiles: [...changed].sort((left, right) =>
			left.localeCompare(right)
		),
		deletedFiles: [...deleted].sort((left, right) =>
			left.localeCompare(right)
		),
	};
}
