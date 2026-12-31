/* oxlint-disable max-lines -- the import graph builder is one cohesive module: resolution, barrels and glob edges share its record types */
/**
 * Reverse import-graph builder for affected test selection.
 * Traces JS/TS static imports, dynamic imports, CommonJS requires, Vitest
 * mocks, Vite `import.meta.glob` patterns, and CSS/SCSS imports.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { Result } from "neverthrow";

import {
	type ModuleInfo,
	type ModuleStatement,
	parseModuleInfo,
	namesOnlyTypes,
	tokenize,
} from "./barrels.ts";
import { cachedValue, isRecord, type ScanCache } from "./scanCache.ts";
import { isStringArray, sha256, TEST_FILE_PATTERN } from "./shared.ts";
import type { WorkspacePackage } from "./workspaces.ts";

export const CODE_EXTENSIONS = new Set([
	".ts",
	".tsx",
	".mts",
	".cts",
	".js",
	".jsx",
	".mjs",
	".cjs",
]);
export const STYLE_EXTENSIONS = new Set([".css", ".scss"]);
/** Directories the import graph and the record never enter: tools, output and dependencies. */
export const SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set([
	".git",
	".spindle",
	".turbo",
	".turbo-test",
	".vite",
	"coverage",
	"dist",
	"node_modules",
	"target",
]);
const EXTENSION_CANDIDATES = [
	".ts",
	".tsx",
	".mts",
	".cts",
	".js",
	".jsx",
	".mjs",
	".cjs",
	".json",
	".css",
	".scss",
];

type ExtractedDependencies = {
	specifiers: string[];
	/** The literal paths of `import("…")` calls: on-demand targets unless the file reaches them statically. */
	onDemand: string[];
	globs: string[];
	/** The specifiers that `vi.mock`-family calls name: their `__mocks__` siblings are inputs too. */
	mocks: string[];
};

/**
 * The `vi.mock`-family calls of `vi` and `vitest` that name a module by a literal (a
 * string or a template without substitution), with an optional type argument over several
 * lines, a space or comments before the path, and an `import()` of the path.
 */
const MOCK_CALL_HEAD =
	/\b(?:vi|vitest)\.(?:mock|doMock|importActual|importMock)\b\s*(?:<[\s\S]{0,300}?>\s*)?\(/g;
/** The module path that follows the `(` of a mock call: comments and an `import()` are skipped. */
const MOCK_PATH = /^\s*(?:import\(\s*)?(["'`])([^"'`\n]+)\1/;
/** How far past a mock call's `(` its module path is looked for. */
const MOCK_PATH_WINDOW = 400;
/** The literal module paths that the `vi.mock`-family calls of a source name. */
function mockSpecifiersOf(source: string): string[] {
	const specifiers: string[] = [];
	for (const head of source.matchAll(MOCK_CALL_HEAD)) {
		const start = head.index + head[0].length;
		const after = source.slice(start, start + MOCK_PATH_WINDOW);
		const withoutComments = after
			.replaceAll(/\/\*[\s\S]*?\*\//g, " ")
			.replaceAll(/\/\/[^\n]*/g, " ");
		const match = MOCK_PATH.exec(withoutComments);
		if (match === null) continue;
		const [, quote, path] = match;
		if (quote === "`" && path.includes("${")) continue;
		specifiers.push(path);
	}
	return specifiers;
}
/** The folder vitest reads a mock of a module from: `__mocks__`, beside the module or at the package root. */
const MOCK_DIRECTORY = "__mocks__";

function loaderForExtension(
	extension: string
): "ts" | "tsx" | "js" | "jsx" | undefined {
	if (extension === ".ts" || extension === ".mts" || extension === ".cts") {
		return "ts";
	}
	if (extension === ".tsx") return "tsx";
	if (extension === ".js" || extension === ".mjs" || extension === ".cjs") {
		return "js";
	}
	if (extension === ".jsx") return "jsx";
	return undefined;
}

function collectMatches(
	source: string,
	pattern: RegExp,
	excludedPrefix?: string
): string[] {
	const results: string[] = [];
	for (const match of source.matchAll(pattern)) {
		const value = match[1];
		if (excludedPrefix === undefined || !value.startsWith(excludedPrefix)) {
			results.push(value);
		}
	}
	return results;
}

const HASHBANG = /^#!.*/;
/** A source without this holds no inline type, so its tokens are not read. */
const INLINE_TYPE = /(?:^|[{,/])[ \t]*type\s/m;
/** An import or a re-export with braces and no other names. */
const BRACES_FROM =
	/\b(?:import|export)\s*\{([^{}]*)\}\s*from\s*["']([^"'\n]+)["']/g;

/**
 * The modules of statements that name only inline types (`import { type X } from "m"`).
 * `verbatimModuleSyntax` keeps the statement without its names, so the module is loaded;
 * Bun's import scan leaves it out.
 */
function inlineTypeSpecifiersOf(source: string): string[] {
	if (!INLINE_TYPE.test(source)) return [];
	// The tokens only: a comment in the braces would hide the statement.
	const code = tokenize(source)
		.filter((token) => token.kind !== "template")
		.map((token) => source.slice(token.start, token.end))
		.join(" ");
	return [...code.matchAll(BRACES_FROM)]
		.filter(([, names]) => namesOnlyTypes(names))
		.map(([, , specifier]) => specifier);
}

/** One transpiler per loader: making one takes about 0.1 ms, and there are thousands of files. */
const transpilers = new Map<string, Bun.Transpiler>();

function transpilerFor(loader: "ts" | "tsx" | "js" | "jsx"): Bun.Transpiler {
	const known = transpilers.get(loader);
	if (known !== undefined) return known;
	const created = new Bun.Transpiler({ loader });
	transpilers.set(loader, created);
	return created;
}

function scanScriptSpecifiers(
	source: string,
	loader: "ts" | "tsx" | "js" | "jsx"
): { specifiers: string[]; onDemand: string[] } {
	const specifiers: string[] = [];
	const onDemand: string[] = [];
	const transpiler = transpilerFor(loader);
	const scanned = Result.fromThrowable(() =>
		// The parser rejects the first line of an executable script.
		transpiler.scanImports(source.replace(HASHBANG, ""))
	)();
	if (scanned.isOk()) {
		for (const entry of scanned.value) {
			if (entry.kind === "dynamic-import") onDemand.push(entry.path);
			else specifiers.push(entry.path);
		}
	} else {
		specifiers.push(
			...collectMatches(
				source,
				/\b(?:from|import|require)[\s(]*["']([^"']+)["']/g
			)
		);
	}
	specifiers.push(
		...inlineTypeSpecifiersOf(source),
		...mockSpecifiersOf(source)
	);
	return { specifiers, onDemand };
}

function scanViteGlobs(source: string): string[] {
	const globs: string[] = [];
	const marker = "import.meta.glob";
	let searchIndex = source.indexOf(marker);
	while (searchIndex !== -1) {
		const openParen = source.indexOf("(", searchIndex + marker.length);
		if (openParen === -1) break;
		const closeParen = source.indexOf(")", openParen + 1);
		if (closeParen === -1) break;
		const rawArgument = source.slice(openParen + 1, closeParen);
		const firstComma = rawArgument.indexOf(",");
		const targetSlice =
			rawArgument.trimStart().startsWith("[") || firstComma === -1
				? rawArgument
				: rawArgument.slice(0, firstComma);
		for (const pattern of collectMatches(
			targetSlice,
			/["']([^"']+)["']/g,
			"!"
		)) {
			globs.push(pattern);
		}
		searchIndex = source.indexOf(marker, closeParen + 1);
	}
	return globs;
}

/** A `@import` list: every quoted name in it is a file, after the first. */
const IMPORT_LIST = /@import\s+((?:["'][^"'\n]+["']\s*,?\s*)+)/g;
/** The names a style file loads: an external or data URL, or a `sass:` module, is no file. */
const NOT_A_FILE = /^(?:sass:|data:|https?:|\/\/|#)/;

/**
 * The files a style file loads: `@use`, `@forward`, every name of an `@import`
 * list, `url()` (also in `@import url()`), `composes … from` and `meta.load-css`.
 */
function styleSpecifiersOf(source: string): string[] {
	const found = [
		...collectMatches(source, /@(?:use|forward)\s+["']([^"']+)["']/g),
		...[...source.matchAll(IMPORT_LIST)].flatMap((match) =>
			collectMatches(String(match.at(1)), /["']([^"'\n]+)["']/g)
		),
		...collectMatches(source, /\burl\(\s*["']?([^"')\s]+)["']?\s*\)/g),
		...collectMatches(
			source,
			/\bcomposes\s*:[^;]*?\bfrom\s+["']([^"']+)["']/g
		),
		...collectMatches(source, /\bmeta\.load-css\(\s*["']([^"']+)["']/g),
	];
	return found.filter((specifier) => !NOT_A_FILE.test(specifier));
}

export function extractDependencies(
	source: string,
	extension: string
): ExtractedDependencies {
	if (STYLE_EXTENSIONS.has(extension)) {
		return {
			specifiers: styleSpecifiersOf(source),
			onDemand: [],
			globs: [],
			mocks: [],
		};
	}
	const loader = loaderForExtension(extension);
	if (loader === undefined) {
		return { specifiers: [], onDemand: [], globs: [], mocks: [] };
	}
	const { specifiers, onDemand } = scanScriptSpecifiers(source, loader);
	return {
		specifiers,
		onDemand,
		globs: scanViteGlobs(source),
		mocks: mockSpecifiersOf(source),
	};
}

function walkFiles(
	rootDirectory: string,
	relativePrefix: string,
	out: string[]
): void {
	const fullDirectory =
		relativePrefix === ""
			? rootDirectory
			: path.join(rootDirectory, relativePrefix);
	if (!existsSync(fullDirectory)) return;
	const entries = readdirSync(fullDirectory, { withFileTypes: true });
	for (const entry of entries) {
		if (SKIPPED_DIRECTORIES.has(entry.name)) continue;
		const relativePath =
			relativePrefix === ""
				? entry.name
				: `${relativePrefix}/${entry.name}`;
		if (entry.isDirectory()) walkFiles(rootDirectory, relativePath, out);
		else if (entry.isFile()) out.push(relativePath);
	}
}

function resolveStyleCandidate(
	clean: string,
	existingFiles: Set<string>
): string | undefined {
	const directory = path.posix.dirname(clean);
	const base = path.posix.basename(clean);
	const candidates = [
		`${clean}.scss`,
		`${clean}.css`,
		path.posix.join(directory, `_${base}.scss`),
		path.posix.join(directory, `_${base}`),
		`${clean}/index.scss`,
		`${clean}/_index.scss`,
	];
	for (const attempt of candidates) {
		const normalized = path.posix.normalize(attempt);
		if (existingFiles.has(normalized)) return normalized;
	}
	return undefined;
}

function resolveScriptCandidate(
	clean: string,
	existingFiles: Set<string>
): string | undefined {
	const jsToTs = clean
		.replace(/\.js$/, ".ts")
		.replace(/\.jsx$/, ".tsx")
		.replace(/\.mjs$/, ".mts")
		.replace(/\.cjs$/, ".cts");
	if (jsToTs !== clean && existingFiles.has(jsToTs)) return jsToTs;
	if (clean.endsWith(".js")) {
		const tsxCandidate = clean.replace(/\.js$/, ".tsx");
		if (existingFiles.has(tsxCandidate)) return tsxCandidate;
	}
	for (const extension of EXTENSION_CANDIDATES) {
		if (existingFiles.has(`${clean}${extension}`)) {
			return `${clean}${extension}`;
		}
	}
	for (const extension of EXTENSION_CANDIDATES) {
		if (existingFiles.has(`${clean}/index${extension}`)) {
			return `${clean}/index${extension}`;
		}
	}
	return undefined;
}

function resolveCandidateFile(
	candidate: string,
	existingFiles: Set<string>,
	isStyle: boolean
): string | undefined {
	const clean = path.posix.normalize(candidate).replace(/^\.\//, "");
	if (existingFiles.has(clean)) return clean;
	return isStyle
		? resolveStyleCandidate(clean, existingFiles)
		: resolveScriptCandidate(clean, existingFiles);
}

function resolveWorkspaceSpecifier(
	specifier: string,
	ws: WorkspacePackage,
	existingFiles: Set<string>,
	isStyle: boolean
): string | undefined {
	const direct = ws.exportsMap.get(specifier);
	if (direct !== undefined) {
		return resolveCandidateFile(direct, existingFiles, isStyle);
	}
	for (const wildcard of ws.wildcardExports) {
		if (!specifier.startsWith(wildcard.prefix)) continue;
		const rest = specifier.slice(wildcard.prefix.length);
		const found = resolveCandidateFile(
			`${wildcard.targetPrefix}${rest}`,
			existingFiles,
			isStyle
		);
		if (found !== undefined) return found;
	}
	if (specifier.startsWith(`${ws.name}/`)) {
		return resolveCandidateFile(
			`${ws.dir}/${specifier.slice(ws.name.length + 1)}`,
			existingFiles,
			isStyle
		);
	}
	return undefined;
}

function resolveSpecifier(
	fromFile: string,
	rawSpecifier: string,
	workspaces: WorkspacePackage[],
	existingFiles: Set<string>
): string | undefined {
	const specifier = rawSpecifier.split("?")[0]?.split("#")[0] ?? rawSpecifier;
	if (specifier === "") return undefined;
	const isStyle = STYLE_EXTENSIONS.has(path.posix.extname(fromFile));
	// A style file names a sibling by its bare name too (`@use "typography"`): the sibling wins.
	if (specifier.startsWith(".") || isStyle) {
		const joined = path.posix.normalize(
			path.posix.join(path.posix.dirname(fromFile), specifier)
		);
		const sibling = resolveCandidateFile(joined, existingFiles, isStyle);
		if (sibling !== undefined || specifier.startsWith(".")) return sibling;
	}
	for (const ws of workspaces) {
		const found = resolveWorkspaceSpecifier(
			specifier,
			ws,
			existingFiles,
			isStyle
		);
		if (found !== undefined) return found;
	}
	return undefined;
}

export type ImportGraph = {
	/** File -> files it imports directly, with barrel names followed to their definitions. */
	dependencies: Map<string, Set<string>>;
	/** File -> files it reaches only through `import.meta.glob`. */
	globDependencies: Map<string, Set<string>>;
	/**
	 * File -> the files it loads with a literal `import("…")` that its module does not also reach
	 * statically: a subset of `globDependencies`. A test loads such a file only when its code runs
	 * the import, so the pass record counts it as an input only when the run used it.
	 */
	onDemandDependencies: Map<string, Set<string>>;
	/** File -> files that depend on it: `dependencies` and `globDependencies` reversed. */
	dependents: Map<string, Set<string>>;
	/** Like `dependents`, but a named import of a barrel reaches the whole barrel. */
	fallbackDependents: Map<string, Set<string>>;
	/** File -> the files it imports directly, a barrel kept whole: the edges `dependents` drops for named imports. */
	broadDependencies: Map<string, Set<string>>;
	barrels: Set<string>;
	/** File -> every path its mocks may be at (present or not): the record hashes each one. */
	mockCandidates: Map<string, Set<string>>;
	/** The disk cache of this graph's parses, when one was given (see `scanCache.ts`). */
	scanCache: ScanCache | undefined;
};

type FileRecord = {
	file: string;
	packageDirectory: string;
	source: string;
	specifiers: string[];
	/** The literal paths of the file's `import("…")` calls (see `ExtractedDependencies`). */
	onDemand: string[];
	globs: string[];
	mocks: string[];
	info: ModuleInfo | undefined;
};

/** The repository's scripts directory: part of the graph, though no workspace package. */
export const SCRIPTS_DIRECTORY = "scripts";
const EXPORT_LIST_PATTERN = /\bexport\s+(?:type\s+)?\{/;

type GraphContext = {
	repositoryRoot: string;
	workspaces: WorkspacePackage[];
	existingFiles: Set<string>;
	infos: Map<string, ModuleInfo>;
	scanCache: ScanCache | undefined;
};

function addEdge(
	edges: Map<string, Set<string>>,
	from: string,
	to: string
): void {
	let targets = edges.get(from);
	if (targets === undefined) {
		targets = new Set();
		edges.set(from, targets);
	}
	targets.add(to);
}

function reverseEdges(
	edgeSets: Map<string, Set<string>>[]
): Map<string, Set<string>> {
	const reversed = new Map<string, Set<string>>();
	for (const edges of edgeSets) {
		for (const [importer, dependencies] of edges) {
			for (const dependency of dependencies) {
				addEdge(reversed, dependency, importer);
			}
		}
	}
	return reversed;
}

/**
 * Follows a name exported by `file` to the files that define it. Returns
 * undefined when the name cannot be followed exactly: the caller then keeps
 * the edge to the whole file.
 */
function resolveExportedName(
	file: string,
	name: string,
	context: GraphContext,
	visited = new Set<string>()
): string[] | undefined {
	const entries = context.infos.get(file)?.barrelEntries;
	if (entries === undefined) return [file];
	if (visited.has(file)) return undefined;
	const nextVisited = new Set([...visited, file]);
	const matching = entries.filter((entry) => entry.exported === name);
	if (matching.length === 0) return undefined;
	const definitions: string[] = [];
	for (const entry of matching) {
		const target = resolveSpecifier(
			file,
			entry.spec,
			context.workspaces,
			context.existingFiles
		);
		if (target === undefined) return undefined;
		const found = resolveExportedName(
			target,
			entry.imported,
			context,
			nextVisited
		);
		if (found === undefined) return undefined;
		definitions.push(...found);
	}
	return definitions;
}

/**
 * The files that a named import from `target` reaches. A name the barrel
 * cannot follow keeps `target` itself, the whole file.
 */
function namedTargets(
	context: GraphContext,
	importer: string,
	target: string,
	statements: ModuleStatement[]
): string[] {
	return statements
		.flatMap((statement) => statement.names)
		.flatMap(
			(name) => resolveExportedName(target, name, context) ?? [target]
		)
		.filter((definition) => definition !== importer);
}

/**
 * Adds the targets of one specifier. The whole target is kept unless every
 * import of the specifier is a named import that the parser read exactly.
 */
function addSpecifierTargets(
	record: FileRecord,
	specifier: string,
	context: GraphContext,
	targets: { precise: Set<string>; broad: Set<string> }
): void {
	const target = resolveSpecifier(
		record.file,
		specifier,
		context.workspaces,
		context.existingFiles
	);
	if (target === undefined || target === record.file) return;
	targets.broad.add(target);
	if (!context.infos.has(target)) {
		targets.precise.add(target);
		return;
	}
	const count = record.specifiers.filter((item) => item === specifier).length;
	const statements = moduleInfoOf(
		record,
		context.scanCache
	).statements.filter((statement) => statement.spec === specifier);
	const isExact =
		statements.length > 0 &&
		statements.length === count &&
		statements.every((statement) => statement.precise);
	if (!isExact) {
		targets.precise.add(target);
		return;
	}
	for (const definition of namedTargets(
		context,
		record.file,
		target,
		statements
	)) {
		targets.precise.add(definition);
	}
}

/** The precise and broad static targets of one file. */
function staticTargets(
	record: FileRecord,
	context: GraphContext
): { precise: Set<string>; broad: Set<string> } {
	const targets = { precise: new Set<string>(), broad: new Set<string>() };
	const specifiers = new Set(record.specifiers);
	for (const specifier of specifiers) {
		addSpecifierTargets(record, specifier, context, targets);
	}
	return targets;
}

/** The module file and each of its extensions: the forms a mock's file name may take. */
function withExtensions(base: string): string[] {
	const files = ["", ...CODE_EXTENSIONS].map(
		(extension) => `${base}${extension}`
	);
	const indexFiles = [...CODE_EXTENSIONS].map(
		(extension) => `${base}/index${extension}`
	);
	return [...files, ...indexFiles];
}

/**
 * The paths a mock of `specifier` may be at, from `record`'s point of view: the
 * `__mocks__` sibling of the module it resolves to, and the file named by the
 * specifier in a `__mocks__` folder (beside a relative module, or at the package
 * root for a bare name, as vitest reads it). Present or not: a record must see
 * a mock that is added or removed.
 */
function mockCandidatesOf(
	record: FileRecord,
	specifier: string,
	context: GraphContext
): string[] {
	const candidates: string[] = [];
	if (specifier.startsWith(".")) {
		const base = path.posix.normalize(
			path.posix.join(path.posix.dirname(record.file), specifier)
		);
		candidates.push(
			...withExtensions(
				path.posix.join(
					path.posix.dirname(base),
					MOCK_DIRECTORY,
					path.posix.basename(base)
				)
			)
		);
	} else {
		candidates.push(
			...withExtensions(
				path.posix.join(
					record.packageDirectory,
					MOCK_DIRECTORY,
					specifier
				)
			)
		);
	}
	const target = resolveSpecifier(
		record.file,
		specifier,
		context.workspaces,
		context.existingFiles
	);
	if (target !== undefined) {
		candidates.push(
			path.posix.join(
				path.posix.dirname(target),
				MOCK_DIRECTORY,
				path.posix.basename(target)
			)
		);
	}
	return candidates;
}

/**
 * The `__mocks__` paths that a file's `vi.mock` calls may name. Each candidate is
 * recorded, present or not; the ones that exist are returned as edges.
 */
function mockTargetsOf(
	record: FileRecord,
	context: GraphContext,
	mockCandidates: Map<string, Set<string>>
): string[] {
	const targets: string[] = [];
	const specifiers = new Set(record.mocks);
	for (const specifier of specifiers) {
		const candidates = mockCandidatesOf(record, specifier, context);
		for (const candidate of candidates) {
			addEdge(mockCandidates, record.file, candidate);
			if (context.existingFiles.has(candidate)) targets.push(candidate);
		}
	}
	return targets;
}

function globMatches(record: FileRecord, packageFiles: string[]): Set<string> {
	const matches = new Set<string>();
	for (const rawPattern of record.globs) {
		const normalized = rawPattern.startsWith("/")
			? path.posix.normalize(`${record.packageDirectory}${rawPattern}`)
			: path.posix.normalize(
					path.posix.join(path.posix.dirname(record.file), rawPattern)
				);
		const glob = new Bun.Glob(normalized);
		for (const candidate of packageFiles) {
			if (candidate !== record.file && glob.match(candidate)) {
				matches.add(candidate);
			}
		}
	}
	return matches;
}

function moduleInfoOf(
	record: FileRecord,
	scanCache: ScanCache | undefined
): ModuleInfo {
	record.info ??= cachedValue({
		cache: scanCache,
		kind: "moduleInfo",
		fields: () => [sha256(record.source)],
		isValid: isModuleInfo,
		compute: () => parseModuleInfo(record.source),
	});
	return record.info;
}

function isExtractedDependencies(
	value: unknown
): value is ExtractedDependencies {
	return (
		isRecord(value) &&
		isStringArray(value.specifiers) &&
		isStringArray(value.onDemand) &&
		isStringArray(value.globs) &&
		isStringArray(value.mocks)
	);
}

function isModuleInfo(value: unknown): value is ModuleInfo {
	if (!isRecord(value) || !Array.isArray(value.statements)) return false;
	const hasValidStatements = value.statements.every(
		(statement: unknown) =>
			isRecord(statement) &&
			typeof statement.spec === "string" &&
			typeof statement.precise === "boolean" &&
			isStringArray(statement.names)
	);
	if (!hasValidStatements) return false;
	// JSON drops an undefined field, so a barrel without entries has none.
	if (value.barrelEntries === undefined) return true;
	return (
		Array.isArray(value.barrelEntries) &&
		value.barrelEntries.every(
			(entry: unknown) =>
				isRecord(entry) &&
				typeof entry.exported === "string" &&
				typeof entry.imported === "string" &&
				typeof entry.spec === "string"
		)
	);
}

function readRecord(
	context: GraphContext,
	packageDirectory: string,
	file: string
): FileRecord | undefined {
	const extension = path.posix.extname(file);
	if (!CODE_EXTENSIONS.has(extension) && !STYLE_EXTENSIONS.has(extension)) {
		return undefined;
	}
	const source = readFileSync(
		path.join(context.repositoryRoot, file),
		"utf8"
	);
	const { specifiers, onDemand, globs, mocks } = cachedValue({
		cache: context.scanCache,
		kind: "dependencies",
		fields: () => [sha256(source), extension],
		isValid: isExtractedDependencies,
		compute: () => extractDependencies(source, extension),
	});
	const record: FileRecord = {
		file,
		packageDirectory,
		source,
		specifiers,
		onDemand,
		globs,
		mocks,
		info: undefined,
	};
	if (!STYLE_EXTENSIONS.has(extension) && EXPORT_LIST_PATTERN.test(source)) {
		const info = moduleInfoOf(record, context.scanCache);
		if (info.barrelEntries !== undefined) context.infos.set(file, info);
	}
	return record;
}

function readAllRecords(
	context: GraphContext,
	directories: string[],
	packageFilesMap: Map<string, string[]>
): { record: FileRecord; packageFiles: string[] }[] {
	const records: { record: FileRecord; packageFiles: string[] }[] = [];
	for (const directory of directories) {
		const packageFiles = packageFilesMap.get(directory) ?? [];
		for (const file of packageFiles) {
			const record = readRecord(context, directory, file);
			if (record !== undefined) records.push({ record, packageFiles });
		}
	}
	return records;
}

/**
 * True when a dynamic import of `specifier` loads a module of the repository on demand: a relative
 * path to a file that is not a barrel, from a file that is not a test (a test's own imports are static).
 */
function isOnDemandSpecifier(
	record: FileRecord,
	specifier: string,
	context: GraphContext
): boolean {
	if (!specifier.startsWith(".") || TEST_FILE_PATTERN.test(record.file)) {
		return false;
	}
	const target = resolveSpecifier(
		record.file,
		specifier,
		context.workspaces,
		context.existingFiles
	);
	// The exact name of the file: the marker plugin then finds the same one. Any other form (no
	// ending, `.js` for `.ts`, a hash) stays static, which holds the file for every test.
	const named = path.posix.normalize(
		path.posix.join(path.posix.dirname(record.file), specifier)
	);
	return (
		target !== undefined &&
		target === named &&
		target !== record.file &&
		!context.infos.has(target)
	);
}

/** The edge maps of the whole graph, filled one file at a time. */
type Edges = {
	dependencies: Map<string, Set<string>>;
	globDependencies: Map<string, Set<string>>;
	onDemandDependencies: Map<string, Set<string>>;
	fallbackStatic: Map<string, Set<string>>;
	fallbackGlobs: Map<string, Set<string>>;
};

/** The targets of one file, by kind (see `ImportGraph`). */
type RecordTargets = {
	precise: Set<string>;
	broad: Set<string>;
	onDemand: Set<string>;
	matches: Set<string>;
};

/**
 * The dynamic imports of a file that load a module on demand. One that the file also reaches
 * statically, or that names a barrel or a package, stays an ordinary static import: it is
 * moved into the file's specifiers. Returns the on-demand ones.
 */
function splitDynamicImports(
	record: FileRecord,
	context: GraphContext
): Set<string> {
	const onDemand = new Set(
		record.onDemand.filter((specifier) =>
			isOnDemandSpecifier(record, specifier, context)
		)
	);
	record.specifiers = [
		...record.specifiers,
		...record.onDemand.filter((specifier) => !onDemand.has(specifier)),
	];
	return onDemand;
}

/**
 * The on-demand targets of a file: the resolved paths of its on-demand specifiers that its static
 * targets do not reach already.
 */
function onDemandTargetsOf(
	record: FileRecord,
	specifiers: ReadonlySet<string>,
	context: GraphContext,
	statics: { precise: Set<string>; broad: Set<string> }
): Set<string> {
	const targets = new Set<string>();
	for (const specifier of specifiers) {
		const target = resolveSpecifier(
			record.file,
			specifier,
			context.workspaces,
			context.existingFiles
		);
		if (
			target === undefined ||
			statics.precise.has(target) ||
			statics.broad.has(target)
		) {
			continue;
		}
		targets.add(target);
	}
	return targets;
}

/** Every target of one file, by kind: static, on demand and glob matches. */
function targetsOfRecord(
	record: FileRecord,
	packageFiles: string[],
	context: GraphContext,
	mockCandidates: Map<string, Set<string>>
): RecordTargets {
	const onDemandSpecifiers = splitDynamicImports(record, context);
	const { precise, broad } = staticTargets(record, context);
	for (const target of mockTargetsOf(record, context, mockCandidates)) {
		precise.add(target);
		broad.add(target);
	}
	const onDemand = onDemandTargetsOf(record, onDemandSpecifiers, context, {
		precise,
		broad,
	});
	// The broad graph keeps every edge: a barrel's whole-file edges reach an on-demand target too.
	for (const target of onDemand) broad.add(target);
	return {
		precise,
		broad,
		onDemand,
		matches: globMatches(record, packageFiles),
	};
}

function addRecordEdges(
	edges: Edges,
	file: string,
	targets: RecordTargets
): void {
	const { precise, broad, onDemand, matches } = targets;
	for (const target of precise) addEdge(edges.dependencies, file, target);
	for (const target of onDemand) {
		addEdge(edges.globDependencies, file, target);
		addEdge(edges.onDemandDependencies, file, target);
	}
	for (const match of matches) {
		if (!precise.has(match) && !onDemand.has(match)) {
			addEdge(edges.globDependencies, file, match);
		}
		addEdge(edges.fallbackGlobs, file, match);
	}
	for (const target of broad) addEdge(edges.fallbackStatic, file, target);
}

/**
 * Builds the import graph of every workspace package. Test selection uses
 * `dependents`; `fallbackDependents` is the broader graph used when the precise
 * one cannot tell.
 */
export function buildGraph(
	repositoryRoot: string,
	workspaces: WorkspacePackage[],
	scanCache?: ScanCache
): ImportGraph {
	const existingFiles = new Set<string>();
	const packageFilesMap = new Map<string, string[]>();
	// The scripts are no workspace package, but their imports of packages are edges too.
	const directories = [...workspaces.map((ws) => ws.dir), SCRIPTS_DIRECTORY];
	for (const directory of directories) {
		const packageFiles: string[] = [];
		walkFiles(repositoryRoot, directory, packageFiles);
		packageFilesMap.set(directory, packageFiles);
		for (const file of packageFiles) existingFiles.add(file);
	}

	const context: GraphContext = {
		repositoryRoot,
		workspaces,
		existingFiles,
		infos: new Map<string, ModuleInfo>(),
		scanCache,
	};
	const records = readAllRecords(context, directories, packageFilesMap);

	const edges: Edges = {
		dependencies: new Map(),
		globDependencies: new Map(),
		onDemandDependencies: new Map(),
		fallbackStatic: new Map(),
		fallbackGlobs: new Map(),
	};
	const mockCandidates = new Map<string, Set<string>>();
	for (const { record, packageFiles } of records) {
		const targets = targetsOfRecord(
			record,
			packageFiles,
			context,
			mockCandidates
		);
		addRecordEdges(edges, record.file, targets);
	}
	const { dependencies, globDependencies, onDemandDependencies } = edges;
	const fallbackStatic = edges.fallbackStatic;
	const fallbackGlobs = edges.fallbackGlobs;

	return {
		dependencies,
		globDependencies,
		onDemandDependencies,
		dependents: reverseEdges([dependencies, globDependencies]),
		fallbackDependents: reverseEdges([fallbackStatic, fallbackGlobs]),
		broadDependencies: fallbackStatic,
		barrels: new Set(context.infos.keys()),
		mockCandidates,
		scanCache,
	};
}
