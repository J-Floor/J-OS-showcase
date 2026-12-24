/* oxlint-disable max-lines -- one cohesive module: the change classifier, the import reader, the resolver and the reach walk share the file's path and text helpers */
/**
 * Which files the typed lint must read after a change. The typed lint checks
 * a file with the types of the whole program, so a change can alter the
 * findings of every file that imports the changed one, directly or through
 * other files. This returns the changed lintable files and every file that
 * reaches one of them through imports. `undefined` means the change cannot be
 * narrowed: lint everything, as before.
 *
 * The edges are a superset of the compile-time references: a regular
 * expression over the raw text, so type-only imports, `import("./x").T`,
 * re-exports and mock paths count. An extra edge only lints one more file.
 */
import path from "node:path";

import { scopeDocument } from "../../packages/lint-typed/src/scope.ts";

import type { WorkspacePackage } from "./workspaces.ts";

/** Above this many files the narrowed run costs about as much as the full one. */
export const TYPED_LINT_LIMIT = 250;

const CODE_EXTENSIONS = [
	".ts",
	".tsx",
	".mts",
	".cts",
	".js",
	".jsx",
	".mjs",
	".cjs",
];
/** Files the typed lint does not read: a change to them needs no lint. */
const NON_CODE_OK = [".scss", ".css", ".md"];
/** An import of one of these names a file the typed lint never reads as code. */
const NON_CODE_IMPORT = [
	".scss",
	".css",
	".sass",
	".less",
	".json",
	".md",
	".svg",
	".png",
	".jpg",
	".jpeg",
	".gif",
	".webp",
	".woff",
	".woff2",
	".ttf",
	".html",
	".txt",
	".wasm",
];
/** Files that turbo's `lint:typed` task names as inputs outside its own package. */
const TURBO_INPUT_PREFIXES = [
	"packages/config-oxlint/",
	"packages/lint-typed/",
	"packages/result/",
	"packages/address/",
	"packages/machine/",
];
const TYPE_SCRIPT_FOLDERS = ["apps/", "packages/"];
const RESOLVE_EXTENSIONS = [
	".ts",
	".tsx",
	".d.ts",
	".mts",
	".cts",
	".js",
	".jsx",
	".mjs",
	".cjs",
];
const JS_TO_TS: Partial<Record<string, string[]>> = {
	".js": [".ts", ".tsx", ".d.ts"],
	".jsx": [".tsx"],
	".mjs": [".mts", ".d.mts"],
	".cjs": [".cts", ".d.cts"],
};

/** A comment right before the path of an import: the text is then read without its comments as well. */
const COMMENT_IN_IMPORT = /\b(?:from|import|import\(|require\()\s*\/[/*]/;
const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//g;
const LINE_COMMENT = /\/\/[^\n]*/g;

/** The patterns that name an import's specifier in a file's text. */
const SPECIFIER_PATTERNS = [
	/\bfrom\s*["']([^"'\n]+)["']/g,
	/\bimport\s*\(\s*["'`]([^"'`\n]+)["'`]/g,
	// With a comment before the path. The text without comments alone is not enough: a string
	// that holds the start of a comment hides what follows it there.
	/\bimport\s*\(\s*\/\*[\s\S]*?\*\/\s*["'`]([^"'`\n]+)["'`]/g,
	/\bfrom\s*\/\*[\s\S]*?\*\/\s*["']([^"'\n]+)["']/g,
	/\bimport\s*["']([^"'\n]+)["']/g,
	/\brequire\s*\(\s*["'`]([^"'`\n]+)["'`]/g,
	/(?:mock|Mock|importActual|requireActual|importOriginal)\w*\s*\(\s*["'`]([^"'`\n]+)["'`]/g,
	/\/\/\/\s*<reference\s+(?:path|types)\s*=\s*["']([^"']+)["']/g,
];
/** The type argument may span lines: `import.meta.glob<Record<string, unknown>>(…)`. */
const GLOB_CALL = /\bimport\.meta\.glob\b[^(]*\(([^)]*)\)/g;
const AUGMENTATION = /\bdeclare\s+(?:global|module)\b/;
const QUOTED = /["'`]([^"'`]+)["'`]/g;
const CONFIG_FILE = /(^|\/)lint-typed\.config\.ts$/;

export type TypedLintReach = {
	repositoryRoot: string;
	changedFiles: string[];
	deletedFiles: string[];
	workspaces: WorkspacePackage[];
	/** What the changes are compared with. Without it, only the new text of a file is read. */
	baseReference?: string;
};

/** A workspace's lint scope: the files its `lint-typed.config.ts` selects. */
type LintScope = {
	dir: string;
	files: Bun.Glob[];
	ignores: Bun.Glob[];
};

/** Forward or reverse import edges: each file to the files it names (or is named by). */
type Edges = Map<string, Set<string>>;

/** The repository's files as the walk sees them, and what a specifier can name. */
type Context = {
	files: Set<string>;
	deleted: Set<string>;
	nodes: string[];
	workspaces: WorkspacePackage[];
};

type Resolved = { deletedHit: boolean; targets: string[] };

/** The resolutions made so far, by directory and specifier, and whether one named a deleted file. */
type ResolutionCache = { memo: Map<string, Resolved>; deletedHit: boolean };

function isCodeFile(file: string): boolean {
	return CODE_EXTENSIONS.some((extension) => file.endsWith(extension));
}

function isUnderTypeFolders(file: string): boolean {
	return TYPE_SCRIPT_FOLDERS.some((folder) => file.startsWith(folder));
}

function isOutsideScripts(file: string): boolean {
	return file !== "scripts" && !file.startsWith("scripts/");
}

function isNonCodeOk(file: string): boolean {
	return NON_CODE_OK.some((extension) => file.endsWith(extension));
}

/** A changed file whose path alone makes the narrowing unsafe. */
function isUnsafeByPath(file: string): boolean {
	return (
		TURBO_INPUT_PREFIXES.some((prefix) => file.startsWith(prefix)) ||
		file.endsWith(".d.ts") ||
		CONFIG_FILE.test(file) ||
		isTsconfig(file) ||
		!file.includes("/") // a root file
	);
}

function isTsconfig(file: string): boolean {
	const name = path.posix.basename(file);
	return name.startsWith("tsconfig") && name.endsWith(".json");
}

/**
 * A file whose text makes it a global script or a global augmentation: the files that use what
 * it declares import nothing, so no edge leads to them.
 */
function isGlobalScriptText(text: string): boolean {
	return AUGMENTATION.test(text) || !/^[ \t]*(?:import|export)\b/m.test(text);
}

/** The stdout of a git search that may find nothing, or undefined when git fails. */
function gitSearch(repositoryRoot: string, args: string[]): string | undefined {
	const result = Bun.spawnSync(["git", ...args], {
		cwd: repositoryRoot,
		stdout: "pipe",
		stderr: "pipe",
		env: { ...process.env, GIT_LITERAL_PATHSPECS: "1" },
	});
	// 1 means that nothing was found.
	return result.exitCode > 1
		? undefined
		: new TextDecoder().decode(result.stdout).trim();
}

/**
 * True when one of the files declared something global in the version that the changes start
 * from, or when git cannot tell: an edit that removes the declaration changes every user of it,
 * and the new text does not show that.
 */
function wereGlobal(
	repositoryRoot: string,
	baseReference: string | undefined,
	files: string[]
): boolean {
	if (baseReference === undefined) return false;
	const base = gitSearch(repositoryRoot, [
		"merge-base",
		baseReference,
		"HEAD",
	]);
	if (base === undefined || base === "") return true;
	const declaring = gitSearch(repositoryRoot, [
		"grep",
		"-lE",
		"declare[[:space:]]+(global|module)",
		base,
		"--",
		...files,
	]);
	const scripts = gitSearch(repositoryRoot, [
		"grep",
		"-LE",
		"^[[:space:]]*(import|export)([^[:alnum:]_]|$)",
		base,
		"--",
		...files,
	]);
	return declaring !== "" || scripts !== "";
}

/**
 * The changed code files, or `undefined` when a change lints everything.
 * Only changes outside scripts/ reach here: those have their own lint step.
 */
function changedCodeFiles(
	changedFiles: string[],
	deletedFiles: string[]
): string[] | undefined {
	if (deletedFiles.some((file) => !isNonCodeOk(file))) return undefined;
	const code: string[] = [];
	for (const file of changedFiles.filter((name) => isOutsideScripts(name))) {
		if (!isCodeFile(file)) {
			if (isNonCodeOk(file)) continue;
			return undefined;
		}
		if (!isUnderTypeFolders(file) || isUnsafeByPath(file)) return undefined;
		code.push(file);
	}
	return code;
}

/** The repository's files by git, tracked and untracked (not ignored), or undefined when git fails. */
function repositoryFiles(repositoryRoot: string): Set<string> | undefined {
	const result = Bun.spawnSync(
		["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
		{ cwd: repositoryRoot, stdout: "pipe", stderr: "pipe" }
	);
	if (result.exitCode !== 0) return undefined;
	return new Set(
		new TextDecoder()
			.decode(result.stdout)
			.split("\0")
			.filter((file) => file.length > 0)
	);
}

/** The repo paths a relative base may name, as TypeScript finds them (every match counts). */
function resolutionCandidates(base: string): string[] {
	const candidates = new Set<string>([base]);
	const extension = path.posix.extname(base);
	const stem = extension === "" ? base : base.slice(0, -extension.length);
	const mapped = JS_TO_TS[extension] ?? [];
	for (const replacement of mapped) {
		candidates.add(stem + replacement);
	}
	for (const suffix of RESOLVE_EXTENSIONS) {
		candidates.add(base + suffix);
		candidates.add(path.posix.join(base, `index${suffix}`));
	}
	return [...candidates];
}

/** The repo files a base path names, and whether one of them was deleted. */
function resolveBase(base: string, context: Context): Resolved {
	const resolved: Resolved = { deletedHit: false, targets: [] };
	for (const candidate of resolutionCandidates(base)) {
		if (context.deleted.has(candidate)) resolved.deletedHit = true;
		if (context.files.has(candidate)) resolved.targets.push(candidate);
	}
	return resolved;
}

/** The workspace package a bare specifier names: the longest matching name. */
function workspaceOf(
	specifier: string,
	workspaces: WorkspacePackage[]
): WorkspacePackage | undefined {
	return workspaces
		.filter(
			(workspace) =>
				specifier === workspace.name ||
				specifier.startsWith(`${workspace.name}/`)
		)
		.sort((left, right) => right.name.length - left.name.length)
		.at(0);
}

/** A bare specifier of a workspace package: its export, else its wildcard, else every code file of the package. */
function resolvePackage(
	specifier: string,
	workspacePackage: WorkspacePackage,
	context: Context
): Resolved {
	const exact = workspacePackage.exportsMap.get(specifier);
	if (exact !== undefined) {
		const resolved = resolveBase(exact, context);
		if (resolved.targets.length > 0) return resolved;
	}
	for (const wildcard of workspacePackage.wildcardExports) {
		// The prefix ends with its slash: `@j-os/pkg/icons/`.
		if (!specifier.startsWith(wildcard.prefix)) continue;
		const rest = specifier.slice(wildcard.prefix.length);
		const resolved = resolveBase(
			path.posix.normalize(wildcard.targetPrefix + rest),
			context
		);
		if (resolved.targets.length > 0) return resolved;
	}
	return {
		deletedHit: false,
		targets: context.nodes.filter((node) =>
			node.startsWith(`${workspacePackage.dir}/`)
		),
	};
}

/**
 * The repo files one specifier of `importer` may name. A non-code specifier
 * or an external package names none.
 */
function targetsOf(
	specifier: string,
	importer: string,
	context: Context
): Resolved {
	const none: Resolved = { deletedHit: false, targets: [] };
	if (
		NON_CODE_IMPORT.includes(path.posix.extname(specifier)) &&
		!specifier.endsWith(".d.ts")
	) {
		return none;
	}
	if (/^\.{1,2}(?:\/|$)/.test(specifier)) {
		return resolveBase(
			path.posix.normalize(
				path.posix.join(path.posix.dirname(importer), specifier)
			),
			context
		);
	}
	if (specifier.startsWith("/")) return none;
	const workspacePackage = workspaceOf(specifier, context.workspaces);
	return workspacePackage === undefined
		? none
		: resolvePackage(specifier, workspacePackage, context);
}

/** The package directory (apps/x or packages/x) a file lies in. */
function packageDirectoryOf(file: string): string | undefined {
	const match = /^(?:apps|packages)\/[^/]+(?=\/)/.exec(file);
	return match?.[0];
}

/** The nodes one `import.meta.glob` argument list matches, relative to the importer. */
function globMatches(
	call: string,
	importer: string,
	nodes: string[]
): string[] {
	const found = new Set<string>();
	const packageDirectory = packageDirectoryOf(importer);
	const patterns = call.matchAll(QUOTED);
	for (const match of patterns) {
		const pattern = match[1];
		const full = pattern.startsWith("/")
			? `${packageDirectory ?? "."}${pattern}`
			: path.posix.join(path.posix.dirname(importer), pattern);
		const normalized = path.posix.normalize(full);
		const literal = normalized.split(/[*?{[]/)[0] ?? "";
		const prefix = literal.slice(0, literal.lastIndexOf("/") + 1);
		const glob = new Bun.Glob(normalized);
		for (const node of nodes) {
			if (node.startsWith(prefix) && glob.match(node)) found.add(node);
		}
	}
	return [...found];
}

/** Every specifier named in one file's text, by the patterns of SPECIFIER_PATTERNS. */
function specifiersOf(text: string): string[] {
	const texts = COMMENT_IN_IMPORT.test(text)
		? [
				text,
				text
					.replaceAll(BLOCK_COMMENT, " ")
					.replaceAll(LINE_COMMENT, ""),
			]
		: [text];
	return texts.flatMap((part) =>
		SPECIFIER_PATTERNS.flatMap((pattern) =>
			[...part.matchAll(pattern)].flatMap((match) => match.slice(1, 2))
		)
	);
}

/** The repo files one file's text imports: its specifiers and its glob matches. */
function importsOf(
	importer: string,
	text: string,
	context: Context,
	cache: ResolutionCache
): Set<string> {
	const targets = new Set<string>();
	const directory = path.posix.dirname(importer);
	for (const specifier of specifiersOf(text)) {
		const key = `${directory}\0${specifier}`;
		let resolved = cache.memo.get(key);
		if (resolved === undefined) {
			resolved = targetsOf(specifier, importer, context);
			cache.memo.set(key, resolved);
		}
		if (resolved.deletedHit) cache.deletedHit = true;
		for (const target of resolved.targets) targets.add(target);
	}
	const globCalls = text.matchAll(GLOB_CALL);
	for (const call of globCalls) {
		const matches = globMatches(call[1], importer, context.nodes);
		for (const target of matches) targets.add(target);
	}
	return targets;
}

/** The forward edges of every code node, and whether a specifier named a deleted file. */
function buildEdges(
	context: Context,
	texts: Map<string, string>
): { forward: Edges; deletedHit: boolean } {
	const forward: Edges = new Map();
	const cache: ResolutionCache = { memo: new Map(), deletedHit: false };
	for (const importer of context.nodes) {
		const text = texts.get(importer) ?? "";
		forward.set(importer, importsOf(importer, text, context, cache));
	}
	return { forward, deletedHit: cache.deletedHit };
}

function reverseOf(forward: Edges): Edges {
	const reverse: Edges = new Map();
	for (const [importer, targets] of forward) {
		for (const target of targets) {
			const importers = reverse.get(target) ?? new Set<string>();
			importers.add(importer);
			reverse.set(target, importers);
		}
	}
	return reverse;
}

/** Every file reachable from `starts` along `edges`, the starts included. */
function walk(starts: string[], edges: Edges): Set<string> {
	const reached = new Set<string>(starts);
	const queue = [...starts];
	while (queue.length > 0) {
		const file = queue.pop();
		if (file === undefined) break;
		const nexts = edges.get(file) ?? [];
		for (const next of nexts) {
			if (reached.has(next)) continue;
			reached.add(next);
			queue.push(next);
		}
	}
	return reached;
}

/** The glob patterns of a config's `files` or `ignores` value. */
function toGlobs(value: unknown): Bun.Glob[] {
	if (!Array.isArray(value)) return [];
	return value
		.filter((item): item is string => typeof item === "string")
		.map((pattern) => new Bun.Glob(pattern));
}

/** The lint scope of every package under apps/ and packages/, or undefined when a config cannot load. */
async function lintScopesOf(
	repositoryRoot: string
): Promise<LintScope[] | undefined> {
	const document = await scopeDocument(repositoryRoot);
	if (document.isErr()) return undefined;
	const scopes: LintScope[] = [];
	for (const entry of document.value.packages) {
		const directory = path.posix.dirname(entry.config);
		if (!isUnderTypeFolders(`${directory}/`)) continue;
		const scope = (entry.scope ?? {}) as {
			files?: unknown;
			ignores?: unknown;
		};
		scopes.push({
			dir: directory,
			files: toGlobs(scope.files),
			ignores: toGlobs(scope.ignores),
		});
	}
	return scopes;
}

/**
 * Files the lint tool leaves out whatever a scope says; it fails when one is named. Any other
 * file it leaves out would fail the step too, so a gap here shows and never hides a finding.
 */
const NEVER_LINTED =
	/\.d\.[cm]?ts$|(?:^|\/)(?:vite|vitest)\.config\.[cm]?[jt]s$/;

/** True when a package's scope selects the file: its `files` match and its `ignores` do not. */
function isLintable(file: string, scopes: LintScope[]): boolean {
	if (NEVER_LINTED.test(file)) return false;
	return scopes.some((scope) => {
		if (!file.startsWith(`${scope.dir}/`)) return false;
		const relative = file.slice(scope.dir.length + 1);
		return (
			scope.files.some((glob) => glob.match(relative)) &&
			!scope.ignores.some((glob) => glob.match(relative))
		);
	});
}

/** The text of every code node, read at once. A file that cannot be read has no entry. */
async function readTexts(
	repositoryRoot: string,
	nodes: string[]
): Promise<Map<string, string>> {
	const entries = await Promise.all(
		nodes.map(async (file) => {
			const text = await Bun.file(path.join(repositoryRoot, file))
				.text()
				.catch(() => null);
			return [file, text] as const;
		})
	);
	return new Map(
		entries.filter(
			(entry): entry is readonly [string, string] => entry[1] !== null
		)
	);
}

/**
 * The changed files and every file that reaches one of them. Undefined when one of these
 * declares something global or augments a module: its users import nothing.
 */
function importersOf(
	changed: string[],
	forward: Edges,
	texts: ReadonlyMap<string, string>
): Set<string> | undefined {
	const reached = walk(changed, reverseOf(forward));
	const hasAugmentation = [...reached].some((file) =>
		AUGMENTATION.test(texts.get(file) ?? "")
	);
	return hasAugmentation ? undefined : reached;
}

/** The changed files and every file that reaches one of them, or undefined when that cannot be told. */
async function reachOfChange(
	options: TypedLintReach,
	changedCode: string[],
	deleted: string[]
): Promise<Set<string> | undefined> {
	const { repositoryRoot, workspaces } = options;
	const files = repositoryFiles(repositoryRoot);
	if (files === undefined) return undefined;
	const nodes = [...files].filter(
		(file) => isUnderTypeFolders(file) && isCodeFile(file)
	);
	const texts = await readTexts(repositoryRoot, nodes);
	// An unreadable file has no text, so it counts as a global script.
	const hasUnsafeText =
		changedCode.some((file) => isGlobalScriptText(texts.get(file) ?? "")) ||
		wereGlobal(repositoryRoot, options.baseReference, changedCode);
	if (hasUnsafeText) return undefined;

	const { forward, deletedHit } = buildEdges(
		{ files, deleted: new Set(deleted), nodes, workspaces },
		texts
	);
	// A file a lint-typed config imports changes what the config selects or how it reads.
	const configs = nodes.filter((file) => CONFIG_FILE.test(file));
	const configClosure = walk(configs, forward);
	const isConfig = changedCode.some((file) => configClosure.has(file));
	return deletedHit || isConfig
		? undefined
		: importersOf(changedCode, forward, texts);
}

export async function typedLintFilesOf(
	options: TypedLintReach
): Promise<string[] | undefined> {
	const deleted = options.deletedFiles.filter((file) =>
		isOutsideScripts(file)
	);
	const changedCode = changedCodeFiles(options.changedFiles, deleted);
	if (changedCode === undefined) return undefined;
	if (changedCode.length === 0) return [];
	if (changedCode.length > TYPED_LINT_LIMIT) return undefined;

	const reached = await reachOfChange(options, changedCode, deleted);
	if (reached === undefined) return undefined;
	const scopes = await lintScopesOf(options.repositoryRoot);
	if (scopes === undefined) return undefined;
	const lintable = [...reached]
		.filter((file) => isLintable(file, scopes))
		.sort((left, right) => left.localeCompare(right));
	return lintable.length > TYPED_LINT_LIMIT ? undefined : lintable;
}
