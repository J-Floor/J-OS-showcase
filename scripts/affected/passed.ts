/* oxlint-disable max-lines -- the pass record is one cohesive module: its hash, its snapshot and its decisions read the same inputs */
/**
 * The pass record. For each test file it stores entries: the glob modules one
 * pass used, and a hash over every file the test depends on with those modules.
 * A test is skipped when one of its entries has today's hash. This module
 * computes the hash, snapshots and records passes. It runs no test.
 *
 * A test with a hazard has no hash and is never recorded. Anything the hash
 * cannot see is a way for a broken change to pass.
 */

import { statSync } from "node:fs";
import path from "node:path";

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
	statKeyOf,
	unhandedMatchesOf,
	walk,
} from "./passedFiles.ts";
import type { Scan } from "./passedScan.ts";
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
	sha256Fields,
	toPosix,
	turboConfigOf,
	valueOrUndefined,
	TEST_FILE_PATTERN,
} from "./shared.ts";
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
	workspaces: WorkspacePackage[];
	/** The barrels, and the broad imports of the graph (see `ImportGraph`). */
	barrels: ReadonlySet<string>;
	broadDependencies: ReadonlyMap<string, ReadonlySet<string>>;
	/** File -> every path its mocks may be at (see `ImportGraph`): each one is hashed. */
	mockCandidates: ReadonlyMap<string, ReadonlySet<string>>;
	/** Where records live. Default: `<git common dir>/jos-check-affected-passed`. */
	directory?: string;
	/** The environment that tests read. Only values are hashed, never written. */
	environment?: Record<string, string | undefined>;
	runtime?: PassRuntime;
	now?: () => number;
};

/** `ranFiles` is undefined when the run did not list the files that each test loaded. */
export type PassRun = { testFile: string; ranFiles: string[] | undefined };

export type PassRecord = {
	/** Capture each test's files now, before its run. Also starts a fresh read for the decisions. */
	snapshot(testFiles: readonly string[]): void;
	/** Store the passes whose files did not change since `snapshot`. */
	record(passes: readonly PassRun[]): void;
	hasPassed(testFile: string): boolean;
	/** True when a list of the files that a run loaded would let this test be skipped more often. */
	needsRunList(testFile: string): boolean;
	prune(): void;
};

/** Bump when the hashed inputs change: old entries then miss. */
const KEY_VERSION = "jos-pass-record/v10";
const FIXED_ENVIRONMENT = ["TZ", "NODE_ENV", "CI", "VITEST"];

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
		}
	>;
	/** Read for hasPassed. snapshot() starts it afresh. */
	sharedReader: FileReader;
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

type Summary = { environmentNames: string[] };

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
	for (const member of members) {
		const scan = factsOf(reader, member)?.scan;
		if (scan === undefined) continue;
		const isBlocked =
			scan.hazards.length > 0 || hasUnresolvedRaw(reader, member);
		if (isBlocked) return undefined;
		scans.push(scan);
	}
	if (!networkIsGuarded(scans)) return undefined;
	const names = new Set([
		...FIXED_ENVIRONMENT,
		...turboNames,
		...scans.flatMap((scan) => scan.environmentNames),
	]);
	return { environmentNames: [...names].sort() };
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
};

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
	const { modules, loaded, unloaded = [] } = files;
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
	const summary = summarize(reader, members, state.turboNames);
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
	for (const member of members) {
		fields.push(
			factsOf(reader, member)?.pairDigest ??
				sha256Fields([member, "absent"])
		);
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

function snapshotTests(state: State, testFiles: readonly string[]): void {
	// The decisions read through a reader that starts empty, so they see edits made since the snapshot.
	state.sharedReader = createFileReader(state.graph);
	const reader = createFileReader(state.graph);
	const takenAt = Date.now();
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
		state.snapshots.set(testFile, {
			takenAt,
			files,
			hashes,
			stats,
			shapingDigest: info.shaping.digest,
			barrelFields: barrelFieldsOf(reader, files),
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

/**
 * The files that a pass used, from the run's own list: the glob modules, and every file
 * that the closure of the test and those modules does not hold. Undefined when the test
 * cannot be read, or when a file that the snapshot does not hold changed during the run.
 */
function filesOfPass(
	state: State,
	reader: FileReader,
	testFile: string,
	listed: readonly string[]
): RecordedFiles | undefined {
	const { repositoryRoot } = state.graph;
	const snapshot = state.snapshots.get(testFile);
	const info = testRootsOf(reader, testFile);
	if (snapshot === undefined || info === undefined) return undefined;
	const reach = reachOf(reader, testFile, info.roots);
	if (reach === undefined) return undefined;
	const ranFiles = [
		...new Set(listed.map((file) => runPathOf(repositoryRoot, file))),
	]
		.filter((file): file is string => file !== undefined)
		.sort();
	const modules = ranFiles.filter((file) => reach.isGlobTarget(file));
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
	return unchangedAfter(repositoryRoot, unseen, snapshot.takenAt)
		? { modules, loaded }
		: undefined;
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

function recordOne(
	state: State,
	store: string,
	reader: FileReader,
	pass: PassRun
): void {
	const testFile = toPosix(pass.testFile);
	if (!unchangedSince(state, testFile, reader)) return;
	const files =
		pass.ranFiles === undefined
			? wideFilesOf(reader, testFile)
			: filesOfPass(state, reader, testFile, pass.ranFiles);
	if (files === undefined) return;
	const hash = hashOf(state, testFile, files, reader);
	if (hash === undefined) return;
	const isWide = pass.ranFiles === undefined && files.modules.length > 0;
	const entry: Entry = {
		v: ENTRY_VERSION,
		test: testFile,
		modules: isWide ? [] : [...files.modules],
		loaded: [...files.loaded],
		isWide,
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

function hasPassedTest(state: State, testFile: string): boolean {
	const file = toPosix(testFile);
	const { store } = state;
	if (store === undefined) return false;
	const match = readEntries(store, file).find(({ entry }) => {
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
		workspaces: options.workspaces,
		barrels: options.barrels,
		broadDependencies: options.broadDependencies,
		mockCandidates: options.mockCandidates,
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
	};
	return {
		snapshot: (testFiles) => {
			snapshotTests(state, testFiles);
		},
		record: (passes) => {
			recordPasses(state, passes);
		},
		hasPassed: (testFile) => hasPassedTest(state, testFile),
		needsRunList: (testFile) => {
			const file = toPosix(testFile);
			const files = wideFilesOf(state.sharedReader, file);
			return (
				files !== undefined &&
				files.modules.length > 0 &&
				hashOf(state, file, files, state.sharedReader) !== undefined
			);
		},
		prune: () => {
			const { store, now } = state;
			if (store !== undefined) prune(store, now());
		},
	};
}
