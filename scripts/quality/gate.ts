/* oxlint-disable eslint/max-lines -- one gate for both tools: their parsers, the ignore-comment book and the CLI */
/**
 * Turns crapper and dryer output into pass or fail. Neither tool has an exclude
 * flag or an ignore comment, so both live here.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { err, ok, Result } from "neverthrow";
import { parseSync } from "oxc-parser";

import { attempt } from "../result.ts";

type Source = { path: string; text: string };
export type CrapEntry = {
	name: string;
	namespace: string;
	crap: number | null;
};
type DryPair = {
	left: { file: string; startLine: number };
	right: { file: string; startLine: number };
};

type FunctionInfo = {
	name: string;
	line: number;
	hasJsx: boolean;
	/** The class a method or constructor belongs to; undefined for a plain function. */
	owner: string | undefined;
};
type IgnoreComment = { path: string; line: number; reason: string | undefined };

const CRAP_THRESHOLD = 30;
const CRAP_ENTRY =
	/:name "([^"]+)", :namespace "([^"]+)", :complexity \d+, :coverage (?:[\d.]+|nil), :crap ([\d.]+|nil)/g;
const DRY_PAIR =
	// tsgolint-disable-next-line super-linear-regex -- reads dryer's own entries, written by a trusted tool
	/:left \{:file "([^"]+)", :start-line (\d+)[^}]*\}\s*:right \{:file "([^"]+)", :start-line (\d+)/g;
const SOURCE_ROOTS = ["convex", "src"];
const EXTRA_DRY_ROOTS = [
	"apps/web/emails/",
	"apps/web/agreements/",
	"scripts/",
];

type ScoredPackage = { dir: string; roots: string[] };

function checkIsDirectory(path: string): Result<boolean, Error> {
	return attempt(() => existsSync(path) && statSync(path).isDirectory());
}

type Manifest = {
	workspaces?: string[] | { packages?: string[] };
	scripts?: Record<string, string>;
};

function readManifest(path: string): Result<Manifest, Error> {
	return attempt(() => JSON.parse(readFileSync(path, "utf8")) as Manifest);
}

function workspacePatterns(root: string): Result<string[], Error> {
	return readManifest(join(root, "package.json")).map(({ workspaces }) =>
		Array.isArray(workspaces) ? workspaces : (workspaces?.packages ?? [])
	);
}

/** The entries of `names` (relative to `root`) that are directories. */
function directoriesAmong(
	root: string,
	names: string[]
): Result<string[], Error> {
	return Result.combine(
		names.map((name) => checkIsDirectory(join(root, name)))
	).map((flags) => names.filter((_, index) => flags[index]));
}

function expandWorkspace(
	root: string,
	pattern: string
): Result<string[], Error> {
	const parent = /^([^*?[\]{}]+)\/\*$/.exec(pattern)?.[1];
	return parent === undefined
		? err(
				new Error(
					`Workspace pattern "${pattern}" is not of the form dir/*.`
				)
			)
		: checkIsDirectory(join(root, parent)).andThen((exists) =>
				exists
					? attempt(() => readdirSync(join(root, parent))).andThen(
							(names) =>
								directoriesAmong(
									root,
									names.map((name) => `${parent}/${name}`)
								)
						)
					: ok([])
			);
}

// Coverage comes from vitest, so a package tested by another runner (bun test)
// has nothing to score.
const VITEST_TEST_SCRIPT = /\bvitest\b/;

function checkRunsVitest(
	root: string,
	directory: string
): Result<boolean, Error> {
	const manifestPath = join(root, directory, "package.json");
	return existsSync(manifestPath)
		? readManifest(manifestPath).map((manifest) =>
				VITEST_TEST_SCRIPT.test(manifest.scripts?.test ?? "")
			)
		: ok(false);
}

function compareByDirectory(left: ScoredPackage, right: ScoredPackage): number {
	if (left.dir === right.dir) return 0;
	return left.dir < right.dir ? -1 : 1;
}

function scoredPackage(
	root: string,
	directory: string
): Result<ScoredPackage[], Error> {
	return checkRunsVitest(root, directory).andThen((tested) =>
		tested
			? directoriesAmong(join(root, directory), SOURCE_ROOTS).map(
					(roots) =>
						roots.length > 0 ? [{ dir: directory, roots }] : []
				)
			: ok([])
	);
}

/** Every workspace package tested with vitest that has a source folder, sorted by directory. */
export function scoredPackages(root: string): Result<ScoredPackage[], Error> {
	return workspacePatterns(root)
		.andThen((patterns) =>
			Result.combine(
				patterns.map((pattern) => expandWorkspace(root, pattern))
			)
		)
		.andThen((directories) =>
			Result.combine(
				directories
					.flat()
					.map((directory) => scoredPackage(root, directory))
			)
		)
		.map((packages) => packages.flat().sort(compareByDirectory));
}

const dryRoots = new Map<string, string[]>();
function dryRootList(root: string): Result<string[], Error> {
	const cached = dryRoots.get(root);
	if (cached !== undefined) return ok(cached);
	return scoredPackages(root).map((packages) => {
		const roots = [
			...packages.flatMap((entry) =>
				entry.roots.map((name) => `${entry.dir}/${name}/`)
			),
			...EXTRA_DRY_ROOTS,
		];
		dryRoots.set(root, roots);
		return roots;
	});
}

export function parseCrapEdn(text: string): Result<CrapEntry[], Error> {
	const entries = [...text.matchAll(CRAP_ENTRY)].map((match) => ({
		name: match[1],
		namespace: match[2],
		crap: match[3] === "nil" ? null : Number(match[3]),
	}));
	if (entries.length !== text.split(":name ").length - 1) {
		return err(
			new Error("crap.edn holds an entry this script cannot read.")
		);
	}
	if (entries.length === 0) {
		return err(new Error("crap.edn holds no entries."));
	}
	return ok(entries);
}

export function parseDryEdn(text: string): Result<DryPair[], Error> {
	const pairs = [...text.matchAll(DRY_PAIR)].map((match) => ({
		left: { file: match[1], startLine: Number(match[2]) },
		right: { file: match[3], startLine: Number(match[4]) },
	}));
	return pairs.length === text.split(":score ").length - 1
		? ok(pairs)
		: err(new Error("dry.edn holds a pair this script cannot read."));
}

/** An ESTree node from oxc-parser; its child nodes sit under its other keys. */
type EsNode = { type: string; start: number; [key: string]: unknown };

const JSX_KINDS = new Set(["JSXElement", "JSXFragment"]);
const EXPORT_KINDS = new Set([
	"ExportNamedDeclaration",
	"ExportDefaultDeclaration",
]);
const FUNCTION_KINDS = new Set(["FunctionDeclaration", "TSDeclareFunction"]);
const METHOD_KINDS = new Set([
	"MethodDefinition",
	"TSAbstractMethodDefinition",
]);
const LINE_BREAK = new RegExp("\\r\\n|[\\r\\n\\u2028\\u2029]", "g");
const LINE_SPLIT = new RegExp("\\r\\n|[\\r\\n\\u2028\\u2029]");

function isEsNode(value: unknown): value is EsNode {
	return (
		typeof value === "object" &&
		value !== null &&
		typeof (value as EsNode).type === "string"
	);
}

function childNodes(value: unknown): EsNode[] {
	if (Array.isArray(value)) return value.flatMap((item) => childNodes(item));
	return isEsNode(value) ? [value] : [];
}

function containsJsx(node: EsNode): boolean {
	if (JSX_KINDS.has(node.type)) return true;
	return Object.entries(node).some(
		([key, value]) =>
			key !== "parent" &&
			childNodes(value).some((child) => containsJsx(child))
	);
}

/** The declaration an export statement wraps, or the statement itself. */
function unwrapExport(statement: EsNode): EsNode {
	return EXPORT_KINDS.has(statement.type) && isEsNode(statement.declaration)
		? statement.declaration
		: statement;
}

function methodName(member: EsNode): string | undefined {
	if (member.kind === "constructor") return "constructor";
	const key = member.key;
	if (
		member.kind === "method" &&
		member.computed !== true &&
		isEsNode(key) &&
		key.type === "Identifier"
	)
		return key.name as string;
	return undefined;
}

/** The functions one top-level statement declares: a function, arrow consts, or class methods. */
function functionsOf(
	statement: EsNode,
	lineOf: (node: EsNode) => number
): FunctionInfo[] {
	const declaration = unwrapExport(statement);
	if (FUNCTION_KINDS.has(declaration.type) && isEsNode(declaration.id)) {
		return [
			{
				name: declaration.id.name as string,
				line: lineOf(statement),
				hasJsx: containsJsx(declaration),
				owner: undefined,
			},
		];
	}
	if (declaration.type === "VariableDeclaration") {
		return (declaration.declarations as EsNode[]).flatMap((declarator) => {
			const id = declarator.id as EsNode;
			const init = declarator.init;
			return id.type === "Identifier" && isEsNode(init)
				? [
						{
							name: id.name as string,
							line: lineOf(statement),
							hasJsx: containsJsx(init),
							owner: undefined,
						},
					]
				: [];
		});
	}
	if (declaration.type === "ClassDeclaration" && isEsNode(declaration.id)) {
		const owner = declaration.id.name as string;
		const members = (declaration.body as { body: EsNode[] }).body;
		return members.flatMap((member) => {
			const name = METHOD_KINDS.has(member.type)
				? methodName(member)
				: undefined;
			return name === undefined
				? []
				: [
						{
							name,
							line: lineOf(member),
							hasJsx: containsJsx(member),
							owner,
						},
					];
		});
	}
	return [];
}

/** The offset each line starts at: 0, then the offset just after each line break. */
function lineStartsOf(text: string): number[] {
	return [
		0,
		...[...text.matchAll(LINE_BREAK)].map(
			(match) => match.index + match[0].length
		),
	];
}

/** The 1-based line of an offset: how many line starts are at or before it. */
function lineAt(lineStarts: number[], offset: number): number {
	let low = 0;
	let high = lineStarts.length;
	while (low < high) {
		const middle = (low + high) >>> 1;
		if (lineStarts[middle] <= offset) low = middle + 1;
		else high = middle;
	}
	return low;
}

function functionsIn(source: Source): FunctionInfo[] {
	const { program } = parseSync(source.path, source.text, {
		lang: source.path.endsWith(".tsx") ? "tsx" : "ts",
	});
	const lineStarts = lineStartsOf(source.text);
	function lineOf(node: EsNode): number {
		return lineAt(lineStarts, node.start);
	}
	return (program.body as unknown[])
		.filter((statement) => isEsNode(statement))
		.flatMap((statement) => functionsOf(statement, lineOf));
}

function ignoresIn(source: Source, marker: string): IgnoreComment[] {
	const pattern = new RegExp(
		`^\\s*//\\s*${marker}\\b(?:\\s+--\\s+(\\S.*))?\\s*$`
	);
	return source.text.split(LINE_SPLIT).flatMap((text, index) => {
		const match = pattern.exec(text);
		return match
			? [{ path: source.path, line: index + 1, reason: match[1] }]
			: [];
	});
}

function namespaceOf(path: string): string {
	return path
		.replace(/\.(ts|tsx)$/, "")
		.replace(/^src\//, "")
		.replaceAll("/", ".");
}

function isGeneratedOrDemo(path: string): boolean {
	return (
		/(^|\/)(generated|_generated)\//.test(path) ||
		/\.demo\.tsx?$/.test(path)
	);
}

/** Crapper names a method's namespace after its module plus the class. */
function resolveSource(
	namespace: string,
	byNamespace: Map<string, Source[]>
): { source: Source; owner: string | undefined } | undefined {
	const direct = byNamespace.get(namespace);
	if (direct)
		return direct.length === 1
			? { source: direct[0], owner: undefined }
			: undefined;
	const cut = namespace.lastIndexOf(".");
	const parent = byNamespace.get(namespace.slice(0, Math.max(0, cut)));
	return parent?.length === 1
		? { source: parent[0], owner: namespace.slice(cut + 1) }
		: undefined;
}

/**
 * Collects the ignore comments of one kind, reports those with no reason, and
 * later reports those nothing used.
 */
function ignoreBook(sources: Source[], marker: string) {
	const ignores = sources.flatMap((source) => ignoresIn(source, marker));
	const used = new Set<IgnoreComment>();
	return {
		ignores,
		used,
		missingReasons: ignores
			.filter((ignore) => ignore.reason === undefined)
			.map(
				(ignore) =>
					`${ignore.path}:${ignore.line}: ${marker} needs a reason after --`
			),
		stale: () =>
			ignores
				.filter(
					(ignore) => !used.has(ignore) && ignore.reason !== undefined
				)
				.map(
					(ignore) =>
						`${ignore.path}:${ignore.line}: stale ${marker}, remove it`
				),
	};
}

type CrapContext = {
	byNamespace: Map<string, Source[]>;
	threshold: number;
	only: ReadonlySet<string> | undefined;
	ignores: IgnoreComment[];
	used: Set<IgnoreComment>;
};

/** The problem one crapper entry raises, if any; marks the ignore it uses. */
function crapProblem(
	entry: CrapEntry,
	context: CrapContext
): string | undefined {
	const resolved = resolveSource(entry.namespace, context.byNamespace);
	if (!resolved)
		return `cannot resolve namespace ${entry.namespace} (${entry.name})`;
	const { source, owner } = resolved;
	if (context.only && !context.only.has(source.path)) return undefined;
	if (
		entry.crap === null ||
		entry.crap <= context.threshold ||
		isGeneratedOrDemo(source.path)
	) {
		return undefined;
	}
	const found = functionsIn(source).find(
		(candidate) =>
			candidate.name === entry.name && candidate.owner === owner
	);
	if (!found)
		return `cannot resolve function ${entry.name} in ${source.path}`;
	if (found.hasJsx) return undefined;
	const ignore = context.ignores.find(
		(candidate) =>
			candidate.path === source.path && candidate.line === found.line - 1
	);
	if (ignore) {
		context.used.add(ignore);
		return undefined;
	}
	return `${source.path}:${found.line}: ${entry.name} scores ${entry.crap}, above ${context.threshold}`;
}

export function checkCrap(
	entries: CrapEntry[],
	sources: Source[],
	threshold: number,
	only?: ReadonlySet<string>
): string[] {
	const byNamespace = new Map<string, Source[]>();
	for (const source of sources) {
		const namespace = namespaceOf(source.path);
		byNamespace.set(namespace, [
			...(byNamespace.get(namespace) ?? []),
			source,
		]);
	}
	const scored = only
		? sources.filter((source) => only.has(source.path))
		: sources;
	const { ignores, used, missingReasons, stale } = ignoreBook(
		scored,
		"crap-ignore"
	);
	const context = { byNamespace, threshold, only, ignores, used };
	const problems = entries
		.map((entry) => crapProblem(entry, context))
		.filter((problem) => problem !== undefined);
	return [...missingReasons, ...problems, ...stale()];
}

export function checkDry(pairs: DryPair[], sources: Source[]): string[] {
	const paths = new Set(sources.map((source) => source.path));
	const { ignores, used, missingReasons, stale } = ignoreBook(
		sources,
		"dry-ignore"
	);
	const problems = [...missingReasons];

	for (const { left, right } of pairs) {
		if (!paths.has(left.file) || !paths.has(right.file)) {
			problems.push(`cannot resolve pair ${left.file} and ${right.file}`);
			continue;
		}
		const matching = ignores.filter(
			(ignore) =>
				(ignore.path === left.file &&
					ignore.line === left.startLine - 1) ||
				(ignore.path === right.file &&
					ignore.line === right.startLine - 1)
		);
		for (const ignore of matching) used.add(ignore);
		if (matching.length === 0) {
			problems.push(
				`duplicate: ${left.file}:${left.startLine} and ${right.file}:${right.startLine}`
			);
		}
	}
	return [...problems, ...stale()];
}

/** Whether a repo-relative path is a source file the duplication gate reads; `root` is the repo root. */
export function checkIsDryFile(
	path: string,
	root = "."
): Result<boolean, Error> {
	return dryRootList(root).map(
		(roots) =>
			roots.some((prefix) => path.startsWith(prefix)) &&
			path.endsWith(".ts") &&
			!path.endsWith(".d.ts") &&
			!path.endsWith(".test.ts") &&
			!isGeneratedOrDemo(path)
	);
}

function trackedFiles(directory: string): Result<string[], Error> {
	return attempt(() =>
		execFileSync(
			// tsgolint-disable-next-line no-os-command-from-path -- the developer's own git, as every repo script uses
			"git",
			[
				"ls-files",
				"--cached",
				"--others",
				"--exclude-standard",
				"--",
				directory,
			],
			{ encoding: "utf8" }
		)
	).map((listing) =>
		[...new Set(listing.split("\n"))].filter(
			(path) => path !== "" && existsSync(path)
		)
	);
}

function readSources(paths: string[], prefix = ""): Result<Source[], Error> {
	return attempt(() =>
		paths.map((path) => ({
			path: path.slice(prefix.length),
			text: readFileSync(path, "utf8"),
		}))
	);
}

const FAILED = 1;
const USAGE = 2;

/** Prints each problem; the exit code is 1 when there is any. */
function report(problems: string[]): number {
	for (const problem of problems) console.error(problem);
	return problems.length > 0 ? FAILED : 0;
}

/** The argument without its trailing slashes. */
// dry-ignore -- the TV app strips its base URLs the same way, but it ships in the Chrome 76 bundle and this runs in the root scripts
function packageDirectoryOf(argument: string): string {
	let end = argument.length;
	while (end > 0 && argument[end - 1] === "/") end -= 1;
	return argument.slice(0, end);
}

function changedIn(
	listFile: string,
	prefix: string
): Result<Set<string>, Error> {
	return attempt(() => readFileSync(listFile, "utf8")).map(
		(listing) =>
			new Set(
				listing
					.split("\n")
					.filter((path) => path.startsWith(prefix))
					.map((path) => path.slice(prefix.length))
			)
	);
}

function runCrap(
	argument: string,
	changedList: string | undefined
): Result<number, Error> {
	const packageDirectory = packageDirectoryOf(argument);
	const prefix = `${packageDirectory}/`;
	const only =
		changedList === undefined
			? ok(undefined)
			: changedIn(changedList, prefix);
	return trackedFiles(packageDirectory)
		.andThen((paths) =>
			readSources(
				paths.filter(
					(path) =>
						/\.tsx?$/.test(path) && !/\.(test|d)\.tsx?$/.test(path)
				),
				prefix
			)
		)
		.andThen((sources) =>
			attempt(() =>
				readFileSync(
					join(packageDirectory, ".metrics/crap.edn"),
					"utf8"
				)
			)
				.andThen((edn) => parseCrapEdn(edn))
				.andThen((entries) =>
					only.map((changed) =>
						report(
							checkCrap(entries, sources, CRAP_THRESHOLD, changed)
						)
					)
				)
		);
}

function dryFiles(): Result<string[], Error> {
	return trackedFiles(".").andThen((paths) =>
		Result.combine(paths.map((path) => checkIsDryFile(path))).map((flags) =>
			paths.filter((_, index) => flags[index])
		)
	);
}

function runDry(): Result<number, Error> {
	return dryFiles()
		.andThen((paths) => readSources(paths))
		.andThen((sources) =>
			attempt(() => readFileSync(".metrics/dry.edn", "utf8"))
				.andThen((edn) => parseDryEdn(edn))
				.map((pairs) => report(checkDry(pairs, sources)))
		);
}

function printRoots(argument: string): Result<number, Error> {
	return scoredPackages(".").map((packages) => {
		const found = packages.find(
			(entry) => entry.dir === packageDirectoryOf(argument)
		);
		if (found === undefined) {
			console.error(`Unknown package: ${argument}`);
			return USAGE;
		}
		console.log(found.roots.join(" "));
		return 0;
	});
}

function main([command, argument, changedList]: string[]): Result<
	number,
	Error
> {
	if (command === "crap" && argument) return runCrap(argument, changedList);
	if (command === "packages") {
		return scoredPackages(".").map((packages) => {
			for (const { dir } of packages) console.log(dir);
			return 0;
		});
	}
	if (command === "roots" && argument) return printRoots(argument);
	if (command === "dry") return runDry();
	if (command === "dry-files") {
		return dryFiles().map((paths) => {
			console.log(paths.join("\n"));
			return 0;
		});
	}
	console.error(
		"Usage: gate.ts crap <packageDir> [changedListFile] | dry | dry-files | packages | roots <packageDir>"
	);
	return ok(USAGE);
}

if (import.meta.main) {
	process.exitCode = main(process.argv.slice(2)).match(
		(code) => code,
		(error) => {
			console.error(error.message);
			return FAILED;
		}
	);
}
