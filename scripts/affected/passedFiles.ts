/* oxlint-disable max-lines -- the reader, its walks and the static neighbours share one index of files */
/**
 * The files a test depends on: a reader that reads and hashes each file once, and
 * the closures that the graph and relative literals give. What shapes every run of
 * a package (configs, setup files, lockfile, runtime pins) is in passedShaping.ts.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { CODE_EXTENSIONS, SKIPPED_DIRECTORIES } from "./graph.ts";
import {
	isScan,
	RELATIVE_SPECIFIER,
	type Scan,
	scanPathFactsOf,
	scanSource,
} from "./passedScan.ts";
import { cachedValue, type ScanCache } from "./scanCache.ts";
import { sha256, sha256Fields, valueOrUndefined } from "./shared.ts";
import type { WorkspacePackage } from "./workspaces.ts";

export type FileGraph = {
	repositoryRoot: string;
	dependencies: Map<string, Set<string>>;
	globDependencies: Map<string, Set<string>>;
	/** File -> the files it loads on demand (a subset of `globDependencies`, see `ImportGraph`). */
	onDemandDependencies?: ReadonlyMap<string, ReadonlySet<string>>;
	workspaces: WorkspacePackage[];
	/** The barrels: files whose only statements re-export. */
	barrels: ReadonlySet<string>;
	/** File -> its direct imports, with a named import of a barrel kept as the whole barrel. */
	broadDependencies: ReadonlyMap<string, ReadonlySet<string>>;
	/** File -> every path its mocks may be at, present or not (see `ImportGraph`). */
	mockCandidates: ReadonlyMap<string, ReadonlySet<string>>;
	/** The disk cache of the scans of this graph's files, when one was given (see `scanCache.ts`). */
	scanCache?: ScanCache | undefined;
};

type Facts = {
	hash: string;
	/** sha256 of the file's path and hash: one short field per file in a closure. */
	pairDigest: string;
	source: string | undefined;
	scan: Scan | undefined;
};

export type Shaping = {
	files: string[];
	digest: string;
	environmentNames: string[];
	/** The setup files, and the files that the test configs name: every test of the package loads them. */
	setupRoots: string[];
};

/** `isGlobTarget` says whether a glob of a member of `files` reaches the file. */
type Reach = { files: string[]; isGlobTarget(file: string): boolean };

export type TestRoots = {
	directory: string;
	shaping: Shaping;
	roots: string[];
};

type FileIndex = {
	ids: Map<string, number>;
	names: string[];
	/** What each file is: its facts, or null when it is missing. Read once per reader. */
	facts: (Facts | null | undefined)[];
	staticIds: (number[] | undefined)[];
	globIds: (number[] | undefined)[];
};

/** A walk: the files reached, and the numbers of the files for quick membership tests. */
type Walk = { names: string[]; marks: Set<number> };

export type FileReader = {
	graph: FileGraph;
	shapingCache: Map<string, Shaping | undefined>;
	reachCache: Map<string, Reach | undefined>;
	/** The files that a glob of each file reaches, reversed: target -> the files whose globs reach it. */
	globDependentsOf: Map<string, string[]>;
	/** Files numbered in the order they are first seen, so a walk can mark them in a Set of numbers. */
	index: FileIndex;
	/** Repository files under each static prefix of a glob pattern. */
	listingCache: Map<string, string[]>;
	/** The matches of each file's unhanded globs. */
	unhandedCache: Map<string, string[]>;
};

const RESOLVE_EXTENSIONS = [...CODE_EXTENSIONS, ".json"];
/** The module specifier of a `from "…"` clause: a re-export's target. */
const RE_EXPORT_SPECIFIER = /\bfrom\s*["']([^"'\n]+)["']/g;

/** Directories a glob never matches into: its own tool and the dependency tree. */
const GLOB_SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set([
	".git",
	"node_modules",
]);

/**
 * A file's size, modification time and change time in nanoseconds, or "absent".
 * A change that is put back leaves the content as it was, but moves the change time.
 */
export function statKeyOf(repositoryRoot: string, file: string): string {
	const stats = valueOrUndefined(() =>
		statSync(path.join(repositoryRoot, file), { bigint: true })
	);
	if (stats === undefined) return "absent";
	return `${stats.size}:${stats.mtimeNs}:${stats.ctimeNs}`;
}

export function createFileReader(graph: FileGraph): FileReader {
	const globDependentsOf = new Map<string, string[]>();
	for (const [member, targets] of graph.globDependencies) {
		for (const target of targets) {
			const dependents = globDependentsOf.get(target) ?? [];
			dependents.push(member);
			globDependentsOf.set(target, dependents);
		}
	}
	return {
		graph,
		globDependentsOf,
		shapingCache: new Map(),
		reachCache: new Map(),
		listingCache: new Map(),
		index: {
			ids: new Map(),
			names: [],
			facts: [],
			staticIds: [],
			globIds: [],
		},
		unhandedCache: new Map(),
	};
}

/**
 * What the process has learned about a file, keyed by its path and content hash. A
 * changed file has another hash, so it is read and scanned again; nothing here is
 * keyed by modification time. Each reader still reads and hashes its files.
 */
const factsByContent = new Map<string, Facts>();

function factsOfBuffer(
	file: string,
	buffer: Buffer,
	scanCache: ScanCache | undefined
): Facts {
	const hash = sha256(buffer);
	const key = `${file}\0${hash}`;
	const known = factsByContent.get(key);
	if (known !== undefined) return known;
	const isCode = CODE_EXTENSIONS.has(path.posix.extname(file));
	const source = isCode ? buffer.toString("utf8") : undefined;
	const facts: Facts = {
		hash,
		pairDigest: sha256Fields([file, hash]),
		source,
		scan:
			source === undefined
				? undefined
				: cachedValue({
						cache: scanCache,
						kind: "scan",
						fields: () => [sha256(source), scanPathFactsOf(file)],
						isValid: isScan,
						compute: () => scanSource(source, file),
					}),
	};
	factsByContent.set(key, facts);
	return facts;
}

/** The file's hash and scan, or null when it is missing or unreadable. Read once per reader. */
export function factsOf(reader: FileReader, file: string): Facts | null {
	return factsOfId(reader, idOf(reader, file));
}

function factsOfId(reader: FileReader, id: number): Facts | null {
	const known = reader.index.facts[id];
	if (known !== undefined) return known;
	const file = reader.index.names[id] ?? "";
	// existsSync does not throw: most candidate paths of a specifier do not exist.
	const absolute = path.join(reader.graph.repositoryRoot, file);
	const buffer = existsSync(absolute)
		? valueOrUndefined(() => readFileSync(absolute))
		: undefined;
	const facts =
		buffer === undefined
			? null
			: factsOfBuffer(file, buffer, reader.graph.scanCache);
	reader.index.facts[id] = facts;
	return facts;
}

/**
 * The fields of the barrels among `files`: each re-export specifier with the file it names, or
 * "absent" when it names none. Undefined when a re-export names a package: the reader cannot
 * resolve it, so the pass is not hashed.
 */
export function barrelFieldsOf(
	reader: FileReader,
	files: readonly string[]
): string[] | undefined {
	const fields: string[] = [];
	for (const file of files) {
		if (!reader.graph.barrels.has(file)) continue;
		const source = factsOf(reader, file)?.source ?? "";
		const specifiers = [...source.matchAll(RE_EXPORT_SPECIFIER)].map(
			(match) => String(match.at(1))
		);
		const isRelative = specifiers.every((specifier) =>
			specifier.startsWith(".")
		);
		if (!isRelative) return undefined;
		for (const specifier of specifiers) {
			const found = resolveSpecifier(reader, file, specifier);
			fields.push(file, specifier, found ?? "absent");
		}
	}
	return ["barrels", String(fields.length), ...fields];
}

/**
 * Every path that a mock of the files may be at, sorted. A path that is absent
 * counts too: adding that mock must end the pass, so its absence is hashed.
 */
export function mockCandidatesOfFiles(
	reader: FileReader,
	files: readonly string[]
): string[] {
	const candidates = new Set<string>();
	for (const file of files) {
		const known = reader.graph.mockCandidates.get(file) ?? [];
		for (const candidate of known) candidates.add(candidate);
	}
	return [...candidates].sort();
}

/** The fields of the mock paths of the files: each one's content, or "absent" when there is none. */
export function mockFieldsOf(
	reader: FileReader,
	files: readonly string[]
): string[] {
	const candidates = mockCandidatesOfFiles(reader, files);
	const fields = candidates.map(
		(candidate) =>
			factsOf(reader, candidate)?.pairDigest ??
			sha256Fields([candidate, "absent"])
	);
	return ["mocks", String(fields.length), ...fields];
}

/** The file a relative specifier names. A query or hash (`?raw`, `?url`) names the same file. */
export function resolveSpecifier(
	reader: FileReader,
	from: string,
	specifier: string
): string | undefined {
	const bare = specifier.split(/[?#]/)[0] ?? specifier;
	const normalized = path.posix.normalize(
		path.posix.join(path.posix.dirname(from), bare)
	);
	if (normalized === ".." || normalized.startsWith("../")) return undefined;
	const candidates = [
		normalized,
		...RESOLVE_EXTENSIONS.map((extension) => `${normalized}${extension}`),
		...RESOLVE_EXTENSIONS.map(
			(extension) => `${normalized}/index${extension}`
		),
	];
	return candidates.find((candidate) => factsOf(reader, candidate) !== null);
}

/**
 * The files that the string literals of `text` name, relative to `from`: the relative ones by
 * default, or the ones that `pattern` matches (any literal, with or without `./`).
 */
export function referencesIn(
	reader: FileReader,
	from: string,
	text: string,
	pattern: RegExp = RELATIVE_SPECIFIER
): string[] {
	const found = new Set<string>();
	for (const match of text.matchAll(pattern)) {
		const specifier = match.at(2);
		if (specifier === undefined) continue;
		const resolved = resolveSpecifier(reader, from, specifier);
		if (resolved !== undefined) found.add(resolved);
	}
	return [...found];
}

/** True when a `?raw` or `?url` specifier of the file names no file of the repository. */
export function hasUnresolvedRaw(reader: FileReader, file: string): boolean {
	const specifiers = factsOf(reader, file)?.scan?.rawSpecifiers ?? [];
	return specifiers.some(
		(specifier) => resolveSpecifier(reader, file, specifier) === undefined
	);
}

/** The repository files under the static part of a glob pattern (before its first wildcard). */
function listingOf(reader: FileReader, prefix: string): string[] {
	const cached = reader.listingCache.get(prefix);
	if (cached !== undefined) return cached;
	// A glob sees every directory but these: vite matches dist/ and coverage/ too.
	const listing = walkFiles(
		reader.graph.repositoryRoot,
		prefix,
		GLOB_SKIPPED_DIRECTORIES
	);
	reader.listingCache.set(prefix, listing);
	return listing;
}

/**
 * The files that a glob pattern written in `file` matches, listed on disk. A
 * negated pattern counts as a plain one: the match set can only grow.
 */
function globMatchesOf(
	reader: FileReader,
	file: string,
	pattern: string
): string[] {
	const pathPattern = pattern.replace(/^!/, "");
	const owner = ownerOf(file, reader.graph.workspaces);
	const normalized = pathPattern.startsWith("/")
		? path.posix.normalize(`${owner?.dir ?? ""}${pathPattern}`)
		: path.posix.normalize(
				path.posix.join(path.posix.dirname(file), pathPattern)
			);
	if (normalized === ".." || normalized.startsWith("../")) return [];
	const segments = normalized.split("/");
	const wildcard = segments.findIndex((segment) => /[*?{[]/.test(segment));
	const staticSegments =
		wildcard === -1 ? segments.slice(0, -1) : segments.slice(0, wildcard);
	const prefix = staticSegments.join("/");
	const matcher = new Bun.Glob(normalized);
	return listingOf(reader, prefix)
		.filter((candidate) => candidate !== file && matcher.match(candidate))
		.sort();
}

/** The matches of the file's unhanded globs. Empty when it has none. */
export function unhandedMatchesOf(reader: FileReader, file: string): string[] {
	const cached = reader.unhandedCache.get(file);
	if (cached !== undefined) return cached;
	const patterns = factsOf(reader, file)?.scan?.globPatterns ?? [];
	const matches = [
		...new Set(
			patterns.flatMap((pattern) => globMatchesOf(reader, file, pattern))
		),
	].sort();
	reader.unhandedCache.set(file, matches);
	return matches;
}

const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/g;

/** How many times each relative literal occurs in a source, quoted. */
function literalCountsOf(source: string): Map<string, number> {
	const counts = new Map<string, number>();
	for (const match of source.matchAll(RELATIVE_SPECIFIER)) {
		const literal = match.at(2);
		if (literal !== undefined) {
			counts.set(literal, (counts.get(literal) ?? 0) + 1);
		}
	}
	return counts;
}

/** True when every quoted occurrence of `literal` in the source is the path of an `import(…)` call. */
function onlyInDynamicImports(
	source: string,
	literal: string,
	occurrences: number
): boolean {
	const escaped = literal.replaceAll(REGEX_SPECIAL, "\\$&");
	const dynamic = new RegExp(`\\bimport\\(\\s*(["'\`])${escaped}\\1`, "g");
	return [...source.matchAll(dynamic)].length === occurrences;
}

/**
 * The relative literals of a file that name only its on-demand targets: each one occurs in the
 * file only as the path of an `import(…)` call. A literal that also occurs elsewhere (an array,
 * a static import) stays static.
 */
function onDemandLiteralsOf(
	reader: FileReader,
	file: string,
	source: string
): Set<string> {
	const targets = reader.graph.onDemandDependencies?.get(file);
	const literals = new Set<string>();
	if (targets === undefined || targets.size === 0) return literals;
	for (const [literal, count] of literalCountsOf(source)) {
		const target = resolveSpecifier(reader, file, literal);
		if (target === undefined || !targets.has(target)) continue;
		if (onlyInDynamicImports(source, literal, count)) literals.add(literal);
	}
	return literals;
}

/** An import or a re-export of types only. It is removed before the code runs. */
const TYPE_ONLY_STATEMENT =
	/\b(?:import|export)\s+type\s[^"'`;=]*\bfrom\s*(["'])([^"'\n]+)\1/g;

/** The relative literals of a file that occur only as the path of an import of types. */
function typeOnlyLiteralsOf(source: string): Set<string> {
	const typed = new Map<string, number>();
	for (const match of source.matchAll(TYPE_ONLY_STATEMENT)) {
		const literal = match[2];
		typed.set(literal, (typed.get(literal) ?? 0) + 1);
	}
	if (typed.size === 0) return new Set();
	const counts = literalCountsOf(source);
	return new Set(
		[...typed]
			.filter(([literal, count]) => counts.get(literal) === count)
			.map(([literal]) => literal)
	);
}

/**
 * The files that the relative literals of a source name, except the ones that name an
 * on-demand target only through `import(…)` (see `onDemandLiteralsOf`), or a file only
 * for its types.
 */
function staticLiteralTargetsOf(reader: FileReader, file: string): string[] {
	const source = factsOf(reader, file)?.source ?? "";
	const skipped = onDemandLiteralsOf(reader, file, source).union(
		typeOnlyLiteralsOf(source)
	);
	const found = new Set<string>();
	for (const match of source.matchAll(RELATIVE_SPECIFIER)) {
		const literal = match.at(2);
		if (literal === undefined || skipped.has(literal)) continue;
		const resolved = resolveSpecifier(reader, file, literal);
		if (resolved !== undefined) found.add(resolved);
	}
	return [...found];
}

/**
 * The neighbours of a file along static edges: imports, relative literals and unhanded glob matches.
 * A named import of a barrel reaches the barrel itself, and a barrel reaches every file it re-exports:
 * the barrel's exports are inputs of every test that imports it, whichever name it takes.
 * An on-demand target is not a static neighbour, neither through a literal nor through a barrel.
 */
function staticNeighboursOf(reader: FileReader, file: string): string[] {
	const { barrels, broadDependencies } = reader.graph;
	const onDemand =
		reader.graph.onDemandDependencies?.get(file) ?? new Set<string>();
	const broad = [...(broadDependencies.get(file) ?? [])].filter(
		(target) => !onDemand.has(target)
	);
	return [
		...(reader.graph.dependencies.get(file) ?? []),
		...(barrels.has(file) ? broad : []),
		...broad.filter((target) => barrels.has(target)),
		...staticLiteralTargetsOf(reader, file),
		...unhandedMatchesOf(reader, file),
	];
}

function idOf(reader: FileReader, file: string): number {
	const { index } = reader;
	const known = index.ids.get(file);
	if (known !== undefined) return known;
	const id = index.names.length;
	index.ids.set(file, id);
	index.names.push(file);
	return id;
}

/** The numbered neighbours of a file, along static edges or along glob edges. */
function neighbourIdsOf(
	reader: FileReader,
	id: number,
	isGlob: boolean
): number[] {
	const { index } = reader;
	const cache = isGlob ? index.globIds : index.staticIds;
	const cached = cache[id];
	if (cached !== undefined) return cached;
	const file = index.names[id] ?? "";
	const neighbours = isGlob
		? (reader.graph.globDependencies.get(file) ?? [])
		: staticNeighboursOf(reader, file);
	const ids = [...neighbours].map((next) => idOf(reader, next));
	cache[id] = ids;
	return ids;
}

/**
 * Every file reached from the roots along static edges, and along glob edges too
 * when `hasGlobEdges`. Undefined when one of them is missing or unreadable.
 */
export function walk(
	reader: FileReader,
	roots: readonly string[],
	hasGlobEdges: boolean
): Walk | undefined {
	const marks = new Set<number>();
	const stack: number[] = [];
	for (const root of roots) {
		const id = idOf(reader, root);
		if (marks.has(id)) continue;
		marks.add(id);
		stack.push(id);
	}
	const names: string[] = [];
	for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
		if (factsOfId(reader, id) === null) return undefined;
		names.push(reader.index.names[id] ?? "");
		const edges = hasGlobEdges
			? [
					neighbourIdsOf(reader, id, false),
					neighbourIdsOf(reader, id, true),
				]
			: [neighbourIdsOf(reader, id, false)];
		for (const next of edges.flat()) {
			if (marks.has(next)) continue;
			marks.add(next);
			stack.push(next);
		}
	}
	return { names, marks };
}

/** The full reach of a test (static and glob edges), memoised per reader. */
export function reachOf(
	reader: FileReader,
	testFile: string,
	roots: readonly string[]
): Reach | undefined {
	if (reader.reachCache.has(testFile)) return reader.reachCache.get(testFile);
	const walked = walk(reader, roots, true);
	const reach =
		walked === undefined
			? undefined
			: {
					files: walked.names,
					isGlobTarget: (file: string) =>
						(reader.globDependentsOf.get(file) ?? []).some(
							(member) => walked.marks.has(idOf(reader, member))
						),
				};
	reader.reachCache.set(testFile, reach);
	return reach;
}

export function ownerOf(
	file: string,
	workspaces: readonly WorkspacePackage[]
): WorkspacePackage | undefined {
	let owner: WorkspacePackage | undefined;
	for (const workspace of workspaces) {
		const isInside = file.startsWith(`${workspace.dir}/`);
		const isLonger =
			owner === undefined || workspace.dir.length > owner.dir.length;
		if (isInside && isLonger) owner = workspace;
	}
	return owner;
}

/** Every file under a directory. `skipped` names the directories it does not enter. */
export function walkFiles(
	repositoryRoot: string,
	directory: string,
	skipped: ReadonlySet<string> = SKIPPED_DIRECTORIES
): string[] {
	const found: string[] = [];
	const entries = valueOrUndefined(() =>
		readdirSync(path.join(repositoryRoot, directory), {
			withFileTypes: true,
		})
	);
	const listed = entries ?? [];
	for (const entry of listed) {
		const relative =
			directory === "" ? entry.name : `${directory}/${entry.name}`;
		if (entry.isDirectory()) {
			if (!skipped.has(entry.name)) {
				found.push(...walkFiles(repositoryRoot, relative, skipped));
			}
		} else if (entry.isFile() || entry.isSymbolicLink()) {
			found.push(relative);
		}
	}
	return found;
}
