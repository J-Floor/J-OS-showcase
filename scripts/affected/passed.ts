/* oxlint-disable max-lines -- the pass record is one cohesive module: its hash, its snapshot and its decisions read the same inputs */
/**
 * The pass record. For each test file it stores entries: the glob modules one
 * pass used, and a hash over every file the test depends on with those modules.
 * A test is skipped when one of its entries has today's hash. This module
 * computes the hash, snapshots and records passes. It runs no test.
 *
 * A test that reads files or runs processes by itself has no hash of its own: its
 * entry holds the hash of the whole checkout (see `repositoryState.ts`), so it is
 * skipped only while nothing in the checkout changes. Any other hazard means no
 * entry. Anything the hash cannot see is a way for a broken change to pass.
 */

import { statSync } from "node:fs";
import path from "node:path";

import { installedFieldsOf } from "./installed.ts";
import {
	barrelFieldsOf,
	createFileReader,
	type FileGraph,
	type FileReader,
	factsOf,
	hasUnresolvedRaw,
	mockCandidatesOfFiles,
	mockFieldsOf,
	reachOf,
	resolveSpecifier,
	statKeyOf,
	unhandedMatchesOf,
	walk,
} from "./passedFiles.ts";
import { isRepositoryHazard, type Scan } from "./passedScan.ts";
import { testRootsOf } from "./passedShaping.ts";
import {
	ENTRY_VERSION,
	type Entry,
	prune,
	readEntries,
	storeDirectoryOf,
	touchTest,
	writeEntry,
} from "./passedStore.ts";
import {
	changedAfter,
	type RepositoryState,
	repositoryStateOf,
} from "./repositoryState.ts";
import type { ScanCache } from "./scanCache.ts";
import {
	sha256Fields,
	toPosix,
	turboConfigOf,
	valueOrUndefined,
	TEST_FILE_PATTERN,
} from "./shared.ts";
import { cachedSkeletonHashOf, holdsFunction } from "./skeleton.ts";
import type { WorkspacePackage } from "./workspaces.ts";

type PassRuntime = {
	bun: string;
	node: string;
	platform: string;
	arch: string;
};

export type PassRecordOptions = {
	repositoryRoot: string;
	/** File -> the files it imports directly, repository-relative POSIX paths. */
	dependencies: Map<string, Set<string>>;
	/** File -> the files it reaches only through `import.meta.glob`. */
	globDependencies: Map<string, Set<string>>;
	/** File -> the files it loads on demand, with `import()` (a subset of `globDependencies`). */
	onDemandDependencies?: Map<string, Set<string>>;
	workspaces: WorkspacePackage[];
	/** The barrels, and the broad imports of the graph (see `ImportGraph`). */
	barrels: ReadonlySet<string>;
	broadDependencies: ReadonlyMap<string, ReadonlySet<string>>;
	/** File -> every path its mocks may be at (see `ImportGraph`): each one is hashed. */
	mockCandidates: ReadonlyMap<string, ReadonlySet<string>>;
	/** Where records live. Default: `<git common dir>/jos-check-affected-passed`. */
	directory?: string;
	/** The disk cache of the parses made by the graph (see `scanCache.ts`), when one is used. */
	scanCache?: ScanCache | undefined;
	/** The environment that tests read. Only values are hashed, never written. */
	environment?: Record<string, string | undefined>;
	runtime?: PassRuntime;
	now?: () => number;
	/**
	 * Take what the decisions read as the picture before the run, instead of reading every file
	 * again. An edit after that reading leaves no record: the reading after the run is always
	 * fresh, and it then differs. For a caller that decides once, before its runs.
	 */
	keepsReads?: boolean;
};

/**
 * `ranFiles` is undefined when the run did not list the files that each test loaded.
 * `ranFunctions` is the list of files of which a function ran; undefined means unknown, and a
 * file is then hashed whole. A file that is not in it is hashed by its skeleton (`skeleton.ts`).
 */
export type PassRun = {
	testFile: string;
	ranFiles: string[] | undefined;
	ranFunctions?: string[] | undefined;
	/**
	 * Every file that carried a marker in this run, for any test. A code file outside it was
	 * never marked, so nobody can say that none of its functions ran: it is hashed whole.
	 */
	seenFiles?: ReadonlySet<string>;
};

export type PassRecord = {
	/** Capture each test's files now, before its run. Also starts a fresh read for the decisions. */
	snapshot(testFiles: readonly string[]): void;
	/** Store the passes whose files did not change since `snapshot`. */
	record(passes: readonly PassRun[]): void;
	hasPassed(testFile: string): boolean;
	prune(): void;
};

/** Bump when the hashed inputs change: old entries then miss. */
const KEY_VERSION = "jos-pass-record/v14";
const FIXED_ENVIRONMENT = ["TZ", "NODE_ENV", "CI", "VITEST"];
/** The environment of a repository record: every variable with one of these prefixes, and these names. */
const REPOSITORY_ENVIRONMENT_PREFIXES = [
	"JOS_",
	"TURBO_",
	"BUN_",
	"NODE_",
	"VITE_",
	"GITHUB_",
	"CONVEX_",
];
const REPOSITORY_ENVIRONMENT_NAMES = ["PATH", "HOME", "TMPDIR", "CI"];

type State = {
	graph: FileGraph;
	environment: Record<string, string | undefined>;
	runtime: PassRuntime;
	timeZone: string;
	now: () => number;
	store: string | undefined;
	turboNames: string[];
	/**
	 * Per test: its files, with their hashes and stat keys when the snapshot was taken, in the
	 * same order, and the digest of its shaping inputs and barrel fields.
	 */
	snapshots: Map<
		string,
		{
			takenAt: number;
			files: string[];
			hashes: string[];
			stats: string[];
			shapingDigest: string;
			barrelFields: string[] | undefined;
			/** For a test with repository hazards: the checkout's digest when the snapshot was taken. */
			repositoryDigest: string | undefined;
		}
	>;
	/** Read for hasPassed. snapshot() starts it afresh. */
	sharedReader: FileReader;
	/** When the shared reader was made: none of its reads is older. */
	sharedSince: number;
	keepsReads: boolean;
};

/** The time zone the process runs in; the hash needs it, as Date output depends on it. */
function zoneName(): string | undefined {
	return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function defaultRuntime(): PassRuntime {
	return {
		bun: typeof Bun === "undefined" ? "" : Bun.version,
		node: process.version,
		platform: process.platform,
		arch: process.arch,
	};
}

/** Environment names that turbo passes to the test task, read from turbo.json. */
function turboTestEnvironment(repositoryRoot: string): string[] {
	const parsed = turboConfigOf(repositoryRoot);
	if (typeof parsed !== "object" || parsed === null) return [];
	const root = parsed as Record<string, unknown>;
	const tasks = (root.tasks ?? {}) as Record<
		string,
		Record<string, unknown> | undefined
	>;
	const test = tasks.test ?? {};
	const lists = [
		root.globalEnv,
		root.globalPassThroughEnv,
		test.env,
		test.passThroughEnv,
	];
	return lists
		.filter((list): list is string[] => Array.isArray(list))
		.flat()
		.filter((name) => typeof name === "string");
}

type Summary = {
	environmentNames: string[];
	/** Some file of the test reads files or runs processes: only a repository record holds for it. */
	readsRepository: boolean;
};

/** The checkout's state, read once per reader: a snapshot or a record reads it fresh. */
const repositoryByReader = new WeakMap<
	FileReader,
	{ state: RepositoryState | undefined }
>();
/** The members of a test's repository record, per reader: a test may have several entries. */
const membersByReader = new WeakMap<
	FileReader,
	Map<string, string[] | undefined>
>();
/** The repository hash of each test, per reader: a test may have several entries. */
const repositoryHashesByReader = new WeakMap<
	FileReader,
	Map<string, string | undefined>
>();

/** Answers `compute` once per reader and key: a reader's files do not change while it lives. */
function memoPerReader<Value>(
	memos: WeakMap<FileReader, Map<string, Value>>,
	reader: FileReader,
	key: string,
	compute: () => Value
): Value {
	let memo = memos.get(reader);
	if (memo === undefined) {
		memo = new Map();
		memos.set(reader, memo);
	}
	if (memo.has(key)) return memo.get(key) as Value;
	const value = compute();
	memo.set(key, value);
	return value;
}

/** The installed packages of every workspace, read once per reader. */
const installedByReader = new WeakMap<
	FileReader,
	{ fields: string[] | undefined }
>();

function repositoryOf(
	state: State,
	reader: FileReader
): RepositoryState | undefined {
	const known = repositoryByReader.get(reader);
	if (known !== undefined) return known.state;
	const found = repositoryStateOf(state.graph.repositoryRoot);
	repositoryByReader.set(reader, { state: found });
	return found;
}

function installedOf(state: State, reader: FileReader): string[] | undefined {
	const known = installedByReader.get(reader);
	if (known !== undefined) return known.fields;
	const found = installedFieldsOf(reader, state.graph.workspaces);
	installedByReader.set(reader, { fields: found });
	return found;
}

/** A call to fetch or to a socket class needs a stand-in in the closure: the setup file's guard. */
function networkIsGuarded(scans: readonly Scan[]): boolean {
	const isFetchGuarded =
		!scans.some((scan) => scan.hasFetchCall) ||
		scans.some((scan) => scan.hasFetchStub);
	const isSocketGuarded =
		!scans.some((scan) => scan.hasSocketOpen) ||
		scans.some((scan) => scan.hasSocketStub);
	return isFetchGuarded && isSocketGuarded;
}

/**
 * Summarises the files that run for one test. Undefined when one of them has a
 * hazard, or when it calls fetch and nothing stubs it.
 */
function summarize(
	reader: FileReader,
	members: readonly string[],
	turboNames: readonly string[]
): Summary | undefined {
	const scans: Scan[] = [];
	let hasRepositoryReads = false;
	for (const member of members) {
		const scan = factsOf(reader, member)?.scan;
		if (scan === undefined) continue;
		const isBlocked =
			scan.hazards.some((hazard) => !isRepositoryHazard(hazard)) ||
			hasUnresolvedRaw(reader, member);
		if (isBlocked) return undefined;
		if (scan.hazards.length > 0) hasRepositoryReads = true;
		scans.push(scan);
	}
	if (!networkIsGuarded(scans)) return undefined;
	const names = new Set([
		...FIXED_ENVIRONMENT,
		...turboNames,
		...scans.flatMap((scan) => scan.environmentNames),
	]);
	return {
		environmentNames: [...names].sort(),
		readsRepository: hasRepositoryReads,
	};
}

/** The summary of a test without repository hazards: one that reads files by itself has no hash of this kind. */
function plainSummaryOf(
	reader: FileReader,
	members: readonly string[],
	turboNames: readonly string[]
): Summary | undefined {
	const summary = summarize(reader, members, turboNames);
	return summary === undefined || summary.readsRepository
		? undefined
		: summary;
}

/**
 * The unhanded globs of the members, with their patterns and the names they match.
 * The matched files are members too, so their contents are hashed already.
 */
function globFields(reader: FileReader, members: readonly string[]): string[] {
	const fields: string[] = [];
	for (const member of members) {
		const patterns = factsOf(reader, member)?.scan?.globPatterns ?? [];
		if (patterns.length === 0) continue;
		const matches = unhandedMatchesOf(reader, member);
		fields.push(
			member,
			String(patterns.length),
			...patterns,
			String(matches.length),
			...matches
		);
	}
	return ["globs", String(fields.length), ...fields];
}

/** The environment names and their values (values are hashed, never written). */
function environmentFields(state: State, names: readonly string[]): string[] {
	const fields = [String(names.length)];
	for (const name of names) {
		const value = state.environment[name];
		fields.push(name, value === undefined ? "0" : "1", value ?? "");
	}
	return fields;
}

/**
 * True when every module is a glob target of the test. A pass with no glob module
 * needs no check: the glob counts as the modules that ran, and none did.
 */
function modulesReachedByGlobs(
	reader: FileReader,
	testFile: string,
	roots: readonly string[],
	modules: readonly string[]
): boolean {
	if (modules.length === 0) return true;
	const reach = reachOf(reader, testFile, roots);
	return (
		reach !== undefined &&
		modules.every((module) => reach.isGlobTarget(module))
	);
}

/**
 * A repository path the run loaded: relative to the root, outside `node_modules`.
 * The installed packages are hashed by their links, not by their files.
 */
function isRunFile(file: string): boolean {
	return (
		!path.posix.isAbsolute(file) &&
		!file.startsWith("..") &&
		!file.split("/").includes("node_modules")
	);
}

/**
 * The path, relative to the root, of a file the run loaded: a `file://` URL or an
 * absolute path, with any query removed. Undefined for a path outside the root.
 */
function runPathOf(repositoryRoot: string, listed: string): string | undefined {
	const withoutQuery = listed.replace(/^file:\/\//, "").split("?")[0] ?? "";
	const absolute = path.isAbsolute(withoutQuery)
		? withoutQuery
		: path.join(repositoryRoot, withoutQuery);
	const relative = toPosix(path.relative(repositoryRoot, absolute));
	return isRunFile(relative) ? relative : undefined;
}

/** The files a pass used: its glob modules, and the other files its run loaded. */
type RecordedFiles = {
	modules: readonly string[];
	loaded: readonly string[];
	/** Test files that a glob names: no test loads another, so only their content counts. */
	unloaded?: readonly string[];
	/**
	 * The files of which a function ran. A code file of the closure that is not among them is
	 * hashed by its skeleton. Undefined when the run did not say: every file is hashed whole.
	 */
	ran?: readonly string[] | undefined;
};

/** The edges that a file has, as the graph holds them: they are hashed in place of its body. */
function edgeFieldsOf(graph: FileGraph, file: string): string[] {
	const maps: ReadonlyMap<string, ReadonlySet<string>>[] = [
		graph.dependencies,
		graph.globDependencies,
		graph.onDemandDependencies ?? new Map(),
	];
	return maps.flatMap((map, index) => [
		`edges:${index}`,
		...[...(map.get(file) ?? [])].sort(),
	]);
}

/** The skeleton digest of each file, per reader: a file is read and parsed once for every entry that holds it. */
const skeletonDigestsByReader = new WeakMap<
	FileReader,
	Map<string, string | undefined>
>();

/**
 * The digest of a code file's skeleton and of its edges, or undefined when the file has no
 * skeleton (it is hashed whole). Parsed once per content, through the scan cache.
 */
function skeletonDigestOf(
	reader: FileReader,
	file: string
): string | undefined {
	return memoPerReader(skeletonDigestsByReader, reader, file, () => {
		const facts = factsOf(reader, file);
		if (facts?.source === undefined) return;
		const skeleton = cachedSkeletonHashOf(
			file,
			facts.source,
			reader.graph.scanCache
		);
		return skeleton === undefined
			? undefined
			: sha256Fields([
					file,
					"skeleton",
					skeleton,
					...edgeFieldsOf(reader.graph, file),
				]);
	});
}

/**
 * The files that a hash holds whole even when no function of them ran: the test and its setup
 * files, the targets of `?raw` and `?url` imports, and the matches of unhanded globs (read as text).
 */
function wholeFilesOf(
	reader: FileReader,
	members: readonly string[],
	roots: readonly string[]
): Set<string> {
	const whole = new Set(roots);
	for (const member of members) {
		const raws = factsOf(reader, member)?.scan?.rawSpecifiers ?? [];
		for (const specifier of raws) {
			const target = resolveSpecifier(reader, member, specifier);
			if (target !== undefined) whole.add(target);
		}
		for (const match of unhandedMatchesOf(reader, member)) whole.add(match);
	}
	return whole;
}

/** The field of one member of the closure: its skeleton where no function of it ran, else its content. */
function memberFieldOf(
	reader: FileReader,
	member: string,
	ran: ReadonlySet<string> | undefined,
	whole: ReadonlySet<string>
): string {
	if (ran !== undefined && !ran.has(member) && !whole.has(member)) {
		const skeleton = skeletonDigestOf(reader, member);
		if (skeleton !== undefined) return skeleton;
	}
	return (
		factsOf(reader, member)?.pairDigest ?? sha256Fields([member, "absent"])
	);
}

/**
 * The hash of a test with the files its pass used, or undefined when it cannot be
 * hashed: a missing file, a hazard, an unstubbed fetch, or a module that no
 * glob of the test's reach names.
 */

function hashOf(
	state: State,
	testFile: string,
	files: RecordedFiles,
	reader: FileReader
): string | undefined {
	const { modules, loaded, unloaded = [], ran } = files;
	const info = testRootsOf(reader, testFile);
	if (
		info === undefined ||
		!modulesReachedByGlobs(reader, testFile, info.roots, modules)
	) {
		return undefined;
	}
	const closure = walk(reader, [...info.roots, ...modules, ...loaded], false);
	if (closure === undefined) return undefined;

	const members = closure.names.sort();
	const summary = summaryWithDemandedOf(
		state,
		reader,
		{ testFile, roots: info.roots },
		members
	);
	if (summary === undefined) return undefined;
	const names = [
		...new Set([
			...summary.environmentNames,
			...info.shaping.environmentNames,
		]),
	].sort();

	const fields: string[] = [
		KEY_VERSION,
		"test",
		testFile,
		info.directory,
		String(modules.length),
		...[...modules].sort(),
		String(loaded.length),
		...[...loaded].sort(),
		String(unloaded.length),
		...unloaded.map(
			(file) =>
				factsOf(reader, file)?.pairDigest ??
				sha256Fields([file, "absent"])
		),
		String(members.length),
	];
	const whole = wholeFilesOf(reader, members, info.roots);
	const ranSet = ran === undefined ? undefined : new Set(ran);
	for (const member of members) {
		fields.push(memberFieldOf(reader, member, ranSet, whole));
	}
	fields.push(...mockFieldsOf(reader, members));
	const barrelFields = barrelFieldsOf(reader, members);
	if (barrelFields === undefined) return undefined;
	fields.push(...barrelFields);
	fields.push(...globFields(reader, members));
	const { runtime } = state;
	fields.push(
		info.shaping.digest,
		runtime.bun,
		runtime.node,
		runtime.platform,
		runtime.arch,
		state.timeZone,
		...environmentFields(state, names)
	);
	return sha256Fields(fields);
}

/**
 * The plain summary of a test's members, with every module that the test could load on demand: a
 * hazard in one of them keeps the test unrecorded, used or not, as when those modules were static.
 */
function summaryWithDemandedOf(
	state: State,
	reader: FileReader,
	test: { testFile: string; roots: readonly string[] },
	members: readonly string[]
): Summary | undefined {
	const demanded = demandedMembersOf(reader, test.testFile, test.roots);
	if (demanded === undefined) return undefined;
	return plainSummaryOf(
		reader,
		[...new Set([...members, ...demanded])],
		state.turboNames
	);
}

/** Every file that the test's on-demand targets reach statically: what the test could load, used or not. */
function demandedMembersOf(
	reader: FileReader,
	testFile: string,
	roots: readonly string[]
): string[] | undefined {
	const reach = reachOf(reader, testFile, roots);
	if (reach === undefined) return undefined;
	const targets = onDemandTargetsOf(reader);
	const demanded = reach.files.filter((file) => targets.has(file));
	return walk(reader, demanded, false)?.names;
}

/**
 * The files a test with a repository record could load: its closure, and the closure of each
 * glob module (test files that a glob names are not loaded, as in `wideFilesOf`).
 */
function repositoryMembersOf(
	reader: FileReader,
	testFile: string
): string[] | undefined {
	return memoPerReader(membersByReader, reader, testFile, () =>
		walkRepositoryMembers(reader, testFile)
	);
}

function walkRepositoryMembers(
	reader: FileReader,
	testFile: string
): string[] | undefined {
	const info = testRootsOf(reader, testFile);
	const reach =
		info === undefined ? undefined : reachOf(reader, testFile, info.roots);
	if (info === undefined || reach === undefined) return undefined;
	const modules = reach.files.filter(
		(file) => reach.isGlobTarget(file) && !TEST_FILE_PATTERN.test(file)
	);
	return walk(reader, [...info.roots, ...modules], false)?.names;
}

/** True when the test reads files or runs processes by itself: its entry holds the checkout's digest. */
function repositoryTestOf(
	state: State,
	testFile: string,
	reader: FileReader
): boolean {
	const members = repositoryMembersOf(reader, testFile);
	if (members === undefined) return false;
	return (
		summarize(reader, members, state.turboNames)?.readsRepository === true
	);
}

/**
 * The hash of a test that reads files by itself: the checkout's digest stands for every file
 * it could read. Undefined when the test has a hazard that a repository record cannot hold for.
 */
function repositoryHashOf(
	state: State,
	testFile: string,
	reader: FileReader,
	digest: string
): string | undefined {
	const info = testRootsOf(reader, testFile);
	const members = repositoryMembersOf(reader, testFile);
	if (info === undefined || members === undefined) return undefined;
	const summary = summarize(reader, members, state.turboNames);
	if (summary === undefined || !summary.readsRepository) return undefined;
	const installed = installedOf(state, reader);
	if (installed === undefined) return undefined;
	const environmentNames = new Set([
		...summary.environmentNames,
		...info.shaping.environmentNames,
		...Object.keys(state.environment).filter(
			(name) =>
				REPOSITORY_ENVIRONMENT_PREFIXES.some((prefix) =>
					name.startsWith(prefix)
				) || REPOSITORY_ENVIRONMENT_NAMES.includes(name)
		),
	]);
	const { runtime } = state;
	return sha256Fields([
		KEY_VERSION,
		"repository",
		testFile,
		digest,
		info.shaping.digest,
		String(installed.length),
		...installed,
		runtime.bun,
		runtime.node,
		runtime.platform,
		runtime.arch,
		state.timeZone,
		...environmentFields(state, [...environmentNames].sort()),
	]);
}

function snapshotTests(state: State, testFiles: readonly string[]): void {
	const isKept = state.keepsReads;
	const reader = isKept ? state.sharedReader : createFileReader(state.graph);
	const takenAt = isKept ? state.sharedSince : Date.now();
	// Later decisions read through a reader that starts empty, so they see edits made since the snapshot.
	if (!isKept) state.sharedReader = createFileReader(state.graph);
	for (const testFile of testFiles) {
		const info = testRootsOf(reader, testFile);
		const reach =
			info === undefined
				? undefined
				: reachOf(reader, testFile, info.roots);
		if (info === undefined || reach === undefined) {
			state.snapshots.delete(testFile);
			continue;
		}
		const files = [
			...reach.files,
			...mockCandidatesOfFiles(reader, reach.files),
			...info.shaping.files,
		];
		const hashes = files.map(
			(file) => factsOf(reader, file)?.hash ?? "absent"
		);
		const stats = files.map((file) =>
			statKeyOf(state.graph.repositoryRoot, file)
		);
		const isRepository = repositoryTestOf(state, testFile, reader);
		state.snapshots.set(testFile, {
			takenAt,
			files,
			hashes,
			stats,
			shapingDigest: info.shaping.digest,
			barrelFields: barrelFieldsOf(reader, files),
			repositoryDigest: isRepository
				? repositoryOf(state, reader)?.digest
				: undefined,
		});
	}
}

/**
 * True when every file of the test's snapshot still has its snapshot content
 * hash and stat key, and the shaping inputs still have their digest. Read fresh.
 */
function unchangedSince(
	state: State,
	testFile: string,
	reader: FileReader
): boolean {
	const before = state.snapshots.get(testFile);
	if (before === undefined) return false;
	const now = testRootsOf(reader, testFile);
	if (now === undefined || now.shaping.digest !== before.shapingDigest) {
		return false;
	}
	const barrelFields = barrelFieldsOf(reader, before.files);
	if (
		before.barrelFields === undefined ||
		barrelFields === undefined ||
		barrelFields.join("\0") !== before.barrelFields.join("\0")
	) {
		return false;
	}
	const { repositoryRoot } = state.graph;
	return before.files.every(
		(file, index) =>
			(factsOf(reader, file)?.hash ?? "absent") ===
				before.hashes[index] &&
			statKeyOf(repositoryRoot, file) === before.stats[index]
	);
}

/**
 * True when no file changed after the snapshot. A file known only through the run's own
 * list has no snapshot to compare with, so its change time decides.
 */
function unchangedAfter(
	repositoryRoot: string,
	files: readonly string[],
	takenAt: number
): boolean {
	return files.every((file) => {
		const changedAt = valueOrUndefined(
			() => statSync(path.join(repositoryRoot, file)).ctimeMs
		);
		// The clock of the snapshot has whole milliseconds, the change time has fractions.
		return changedAt !== undefined && Math.floor(changedAt) <= takenAt;
	});
}

/** Every file that some module of the graph loads on demand. */
function onDemandTargetsOf(reader: FileReader): ReadonlySet<string> {
	const targets = new Set<string>();
	const targetSets = [...(reader.graph.onDemandDependencies?.values() ?? [])];
	for (const dependencies of targetSets) {
		for (const target of dependencies) targets.add(target);
	}
	return targets;
}

/**
 * The on-demand modules that a run used. One counts when the run listed it, or when a file the
 * run listed is in its static closure and the test's roots and the modules used so far do not hold
 * that file: the page's own code may have run through a helper alone (or only its constants were read).
 * A module without any function can never be listed for itself, so it always counts.
 * Undefined when a file of a closure cannot be read.
 */
function usedOnDemandOf(
	reader: FileReader,
	roots: readonly string[],
	ranFiles: readonly string[],
	candidates: readonly string[]
): string[] | undefined {
	const ran = new Set(ranFiles);
	const used = new Set<string>(
		candidates.filter(
			(file) => !holdsFunction(factsOf(reader, file)?.source ?? "", file)
		)
	);
	for (let hasGrown = true; hasGrown;) {
		hasGrown = false;
		const held = new Set([
			...used,
			...(walk(reader, [...roots, ...used], false)?.names ?? []),
		]);
		for (const candidate of candidates) {
			if (used.has(candidate)) continue;
			const closure = walk(reader, [candidate], false);
			if (closure === undefined) return undefined;
			if (
				closure.names.some((file) => ran.has(file) && !held.has(file))
			) {
				used.add(candidate);
				hasGrown = true;
			}
		}
	}
	return [...used].sort();
}

/**
 * The files that a pass used, from the run's own list: the glob modules, and every file
 * that the closure of the test and those modules does not hold. Undefined when the test
 * cannot be read, or when a file that the snapshot does not hold changed during the run.
 */
function filesOfPass(
	state: State,
	reader: FileReader,
	testFile: string,
	listed: {
		files: readonly string[];
		functions: readonly string[] | undefined;
		seen: ReadonlySet<string> | undefined;
	}
): RecordedFiles | undefined {
	const { repositoryRoot } = state.graph;
	const snapshot = state.snapshots.get(testFile);
	const info = testRootsOf(reader, testFile);
	if (snapshot === undefined || info === undefined) return undefined;
	const reach = reachOf(reader, testFile, info.roots);
	if (reach === undefined) return undefined;
	const ranFiles = [
		...new Set(listed.files.map((file) => runPathOf(repositoryRoot, file))),
	]
		.filter((file): file is string => file !== undefined)
		.sort();
	const targets = onDemandTargetsOf(reader);
	const onDemand = reach.files.filter((file) => targets.has(file));
	const globModules = ranFiles.filter(
		(file) => reach.isGlobTarget(file) && !targets.has(file)
	);
	const used = usedOnDemandOf(reader, info.roots, ranFiles, onDemand);
	if (used === undefined) return undefined;
	const modules = [...new Set([...globModules, ...used])].sort();
	const roots = [...info.roots, ...modules];
	const held = new Set([
		...modules,
		...(walk(reader, roots, false)?.names ?? []),
	]);
	const loaded = ranFiles.filter((file) => !held.has(file));
	const closure = walk(reader, [...roots, ...loaded], false);
	if (closure === undefined) return undefined;
	const compared = new Set(snapshot.files);
	const unseen = closure.names.filter((file) => !compared.has(file));
	if (!unchangedAfter(repositoryRoot, unseen, snapshot.takenAt)) {
		return undefined;
	}
	if (listed.functions === undefined) return { modules, loaded };
	const withFunctions = new Set(
		listed.functions
			.map((file) => runPathOf(repositoryRoot, file))
			.filter((file): file is string => file !== undefined)
	);
	const ran = closure.names
		.filter(
			(file) =>
				withFunctions.has(file) || listed.seen?.has(file) === false
		)
		.sort();
	return { modules, loaded, ran };
}

/** Every glob target of the test: what a pass holds when its run did not list the files. */
function wideFilesOf(
	reader: FileReader,
	testFile: string
): RecordedFiles | undefined {
	const info = testRootsOf(reader, testFile);
	const reach =
		info === undefined ? undefined : reachOf(reader, testFile, info.roots);
	if (reach === undefined) return undefined;
	const targets = reach.files
		.filter((file) => reach.isGlobTarget(file))
		.sort();
	return {
		modules: targets.filter((file) => !TEST_FILE_PATTERN.test(file)),
		loaded: [],
		unloaded: targets.filter((file) => TEST_FILE_PATTERN.test(file)),
	};
}

/**
 * Records a test that reads files by itself, when the checkout is the one it passed on and no
 * file of it changed during the run. An edit put back during the run leaves the digest as it
 * was, but moves a change time: that is seen here.
 */
function recordRepository(
	state: State,
	store: string,
	reader: FileReader,
	testFile: string
): void {
	const snapshot = state.snapshots.get(testFile);
	const repository = repositoryOf(state, reader);
	if (
		snapshot === undefined ||
		repository === undefined ||
		snapshot.repositoryDigest !== repository.digest ||
		changedAfter(
			state.graph.repositoryRoot,
			repository.files,
			snapshot.takenAt
		)
	) {
		return;
	}
	const hash = repositoryHashOf(state, testFile, reader, repository.digest);
	if (hash === undefined) return;
	writeEntry(
		store,
		{
			v: ENTRY_VERSION,
			test: testFile,
			modules: [],
			loaded: [],
			isWide: false,
			isRepository: true,
			hash,
		},
		state.now()
	);
	state.snapshots.delete(testFile);
}

function recordOne(
	state: State,
	store: string,
	reader: FileReader,
	pass: PassRun
): void {
	const testFile = toPosix(pass.testFile);
	if (!unchangedSince(state, testFile, reader)) return;
	if (repositoryTestOf(state, testFile, reader)) {
		recordRepository(state, store, reader, testFile);
		return;
	}
	const files =
		pass.ranFiles === undefined
			? wideFilesOf(reader, testFile)
			: filesOfPass(state, reader, testFile, {
					files: pass.ranFiles,
					functions: pass.ranFunctions,
					seen: pass.seenFiles,
				});
	if (files === undefined) return;
	const hash = hashOf(state, testFile, files, reader);
	if (hash === undefined) return;
	const isWide = pass.ranFiles === undefined && files.modules.length > 0;
	const entry: Entry = {
		v: ENTRY_VERSION,
		test: testFile,
		modules: isWide ? [] : [...files.modules],
		loaded: [...files.loaded],
		ran: isWide || files.ran === undefined ? undefined : [...files.ran],
		isWide,
		isRepository: false,
		hash,
	};
	writeEntry(store, entry, state.now());
	state.snapshots.delete(testFile);
}

function recordPasses(state: State, passes: readonly PassRun[]): void {
	const { store } = state;
	if (store === undefined) return;
	// A fresh reader: hashes read before the run must not vouch for it.
	const reader = createFileReader(state.graph);
	for (const pass of passes) recordOne(state, store, reader, pass);
}

/** The hash that a repository record of the test would have now, read through the shared reader. */
function repositoryHashFor(state: State, testFile: string): string | undefined {
	const { sharedReader } = state;
	return memoPerReader(
		repositoryHashesByReader,
		sharedReader,
		testFile,
		() => {
			if (!repositoryTestOf(state, testFile, sharedReader)) return;
			const repository = repositoryOf(state, sharedReader);
			if (repository === undefined) return;
			return repositoryHashOf(
				state,
				testFile,
				sharedReader,
				repository.digest
			);
		}
	);
}

function hasPassedTest(state: State, testFile: string): boolean {
	const file = toPosix(testFile);
	const { store } = state;
	if (store === undefined) return false;
	const match = readEntries(store, file).find(({ entry }) => {
		if (entry.isRepository) {
			return repositoryHashFor(state, file) === entry.hash;
		}
		const files = entry.isWide
			? wideFilesOf(state.sharedReader, file)
			: entry;
		return (
			files !== undefined &&
			hashOf(state, file, files, state.sharedReader) === entry.hash
		);
	});
	if (match === undefined) return false;
	touchTest(store, file, state.now());
	return true;
}

export function createPassRecord(options: PassRecordOptions): PassRecord {
	const graph: FileGraph = {
		repositoryRoot: options.repositoryRoot,
		dependencies: options.dependencies,
		globDependencies: options.globDependencies,
		onDemandDependencies: options.onDemandDependencies ?? new Map(),
		workspaces: options.workspaces,
		barrels: options.barrels,
		broadDependencies: options.broadDependencies,
		mockCandidates: options.mockCandidates,
		scanCache: options.scanCache,
	};
	const state: State = {
		graph,
		environment: options.environment ?? process.env,
		runtime: options.runtime ?? defaultRuntime(),
		timeZone: zoneName() ?? "",
		now: options.now ?? Date.now,
		store: storeDirectoryOf(options.repositoryRoot, options.directory),
		turboNames: turboTestEnvironment(options.repositoryRoot),
		snapshots: new Map(),
		sharedReader: createFileReader(graph),
		sharedSince: Date.now(),
		keepsReads: options.keepsReads ?? false,
	};
	return {
		snapshot: (testFiles) => {
			snapshotTests(state, testFiles);
		},
		record: (passes) => {
			recordPasses(state, passes);
		},
		hasPassed: (testFile) => hasPassedTest(state, testFile),
		prune: () => {
			const { store, now } = state;
			if (store !== undefined) prune(store, now());
		},
	};
}
