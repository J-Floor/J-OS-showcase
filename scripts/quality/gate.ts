/* eslint-disable max-lines -- one gate for both tools: their parsers, the ignore-comment book and the CLI */
/**
 * Turns crapper and dryer output into pass or fail. Neither tool has an exclude
 * flag or an ignore comment, so both live here.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { err, ok, Result } from "neverthrow";
import ts from "typescript";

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
	// eslint-disable-next-line sonarjs/super-linear-regex -- reads dryer's own entries, written by a trusted tool
	/:left \{:file "([^"]+)", :start-line (\d+)[^}]*\}\s*:right \{:file "([^"]+)", :start-line (\d+)/g;
const SOURCE_ROOTS = ["convex", "src"];
const EXTRA_DRY_ROOTS = ["apps/web/emails/", "apps/web/agreements/", "scripts/"];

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
function directoriesAmong(root: string, names: string[]): Result<string[], Error> {
	return Result.combine(names.map((name) => checkIsDirectory(join(root, name)))).map((flags) =>
		names.filter((_, index) => flags[index])
	);
}

function expandWorkspace(root: string, pattern: string): Result<string[], Error> {
	const parent = /^([^*?[\]{}]+)\/\*$/.exec(pattern)?.[1];
	return parent === undefined ? err(new Error(`Workspace pattern "${pattern}" is not of the form dir/*.`)) : checkIsDirectory(join(root, parent)).andThen((exists) =>
		exists
			? attempt(() => readdirSync(join(root, parent))).andThen((names) =>
					directoriesAmong(
						root,
						names.map((name) => `${parent}/${name}`)
					)
				)
			: ok([])
	);
}

function checkHasTestScript(root: string, directory: string): Result<boolean, Error> {
	const manifestPath = join(root, directory, "package.json");
	return existsSync(manifestPath) ? readManifest(manifestPath).map((manifest) => manifest.scripts?.test !== undefined) : ok(false);
}

function compareByDirectory(left: ScoredPackage, right: ScoredPackage): number {
	if (left.dir === right.dir) return 0;
	return left.dir < right.dir ? -1 : 1;
}

function scoredPackage(root: string, directory: string): Result<ScoredPackage[], Error> {
	return checkHasTestScript(root, directory).andThen((tested) =>
		tested
			? directoriesAmong(
					join(root, directory),
					SOURCE_ROOTS
				).map((roots) => (roots.length > 0 ? [{ dir: directory, roots }] : []))
			: ok([])
	);
}

/** Every workspace package with a test script and a source folder, sorted by directory. */
export function scoredPackages(root: string): Result<ScoredPackage[], Error> {
	return workspacePatterns(root)
		.andThen((patterns) =>
			Result.combine(patterns.map((pattern) => expandWorkspace(root, pattern)))
		)
		.andThen((directories) =>
			Result.combine(directories.flat().map((directory) => scoredPackage(root, directory)))
		)
		.map((packages) => packages.flat().sort(compareByDirectory));
}

const dryRoots = new Map<string, string[]>();
function dryRootList(root: string): Result<string[], Error> {
	const cached = dryRoots.get(root);
	if (cached !== undefined) return ok(cached);
	return scoredPackages(root).map((packages) => {
		const roots = [
			...packages.flatMap((entry) => entry.roots.map((name) => `${entry.dir}/${name}/`)),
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
		return err(new Error("crap.edn holds an entry this script cannot read."));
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
	return pairs.length === text.split(":score ").length - 1 ? ok(pairs) : err(new Error("dry.edn holds a pair this script cannot read."));
}

function containsJsx(node: ts.Node): boolean {
	return (
		ts.isJsxElement(node) ||
		ts.isJsxSelfClosingElement(node) ||
		ts.isJsxFragment(node) ||
		(ts.forEachChild(node, containsJsx) ?? false)
	);
}

function methodName(member: ts.ClassElement): string | undefined {
	if (ts.isConstructorDeclaration(member)) return "constructor";
	if (ts.isMethodDeclaration(member) && ts.isIdentifier(member.name)) return member.name.text;
	return undefined;
}

/** The functions one top-level statement declares: a function, arrow consts, or class methods. */
function functionsOf(statement: ts.Statement, lineOf: (node: ts.Node) => number): FunctionInfo[] {
	if (ts.isFunctionDeclaration(statement) && statement.name) {
		return [
			{
				name: statement.name.text,
				line: lineOf(statement),
				hasJsx: containsJsx(statement),
				owner: undefined,
			},
		];
	}
	if (ts.isVariableStatement(statement)) {
		return statement.declarationList.declarations.flatMap((declaration) =>
			ts.isIdentifier(declaration.name) && declaration.initializer
				? [
						{
							name: declaration.name.text,
							line: lineOf(statement),
							hasJsx: containsJsx(declaration.initializer),
							owner: undefined,
						},
					]
				: []
		);
	}
	if (ts.isClassDeclaration(statement) && statement.name) {
		const owner = statement.name.text;
		return statement.members.flatMap((member) => {
			const name = methodName(member);
			return name === undefined
				? []
				: [{ name, line: lineOf(member), hasJsx: containsJsx(member), owner }];
		});
	}
	return [];
}

function functionsIn(source: Source): FunctionInfo[] {
	const file = ts.createSourceFile(
		source.path,
		source.text,
		ts.ScriptTarget.Latest,
		true,
		source.path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
	);
	function lineOf(node: ts.Node): number {
		return file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
	}
	return file.statements.flatMap((statement) => functionsOf(statement, lineOf));
}

function ignoresIn(source: Source, marker: string): IgnoreComment[] {
	const pattern = new RegExp(`^\\s*//\\s*${marker}\\b(?:\\s+--\\s+(\\S.*))?\\s*$`);
	return source.text.split("\n").flatMap((text, index) => {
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
	return /(^|\/)(generated|_generated)\//.test(path) || /\.demo\.tsx?$/.test(path);
}

/** Crapper names a method's namespace after its module plus the class. */
function resolveSource(
	namespace: string,
	byNamespace: Map<string, Source[]>
): { source: Source; owner: string | undefined } | undefined {
	const direct = byNamespace.get(namespace);
	if (direct) return direct.length === 1 ? { source: direct[0], owner: undefined } : undefined;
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
			.map((ignore) => `${ignore.path}:${ignore.line}: ${marker} needs a reason after --`),
		stale: () =>
			ignores
				.filter((ignore) => !used.has(ignore) && ignore.reason !== undefined)
				.map((ignore) => `${ignore.path}:${ignore.line}: stale ${marker}, remove it`),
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
function crapProblem(entry: CrapEntry, context: CrapContext): string | undefined {
	const resolved = resolveSource(entry.namespace, context.byNamespace);
	if (!resolved) return `cannot resolve namespace ${entry.namespace} (${entry.name})`;
	const { source, owner } = resolved;
	if (context.only && !context.only.has(source.path)) return undefined;
	if (entry.crap === null || entry.crap <= context.threshold || isGeneratedOrDemo(source.path)) {
		return undefined;
	}
	const found = functionsIn(source).find(
		(candidate) => candidate.name === entry.name && candidate.owner === owner
	);
	if (!found) return `cannot resolve function ${entry.name} in ${source.path}`;
	if (found.hasJsx) return undefined;
	const ignore = context.ignores.find(
		(candidate) => candidate.path === source.path && candidate.line === found.line - 1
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
		byNamespace.set(namespace, [...(byNamespace.get(namespace) ?? []), source]);
	}
	const scored = only ? sources.filter((source) => only.has(source.path)) : sources;
	const { ignores, used, missingReasons, stale } = ignoreBook(scored, "crap-ignore");
	const context = { byNamespace, threshold, only, ignores, used };
	const problems = entries
		.map((entry) => crapProblem(entry, context))
		.filter((problem) => problem !== undefined);
	return [...missingReasons, ...problems, ...stale()];
}

export function checkDry(pairs: DryPair[], sources: Source[]): string[] {
	const paths = new Set(sources.map((source) => source.path));
	const { ignores, used, missingReasons, stale } = ignoreBook(sources, "dry-ignore");
	const problems = [...missingReasons];

	for (const { left, right } of pairs) {
		if (!paths.has(left.file) || !paths.has(right.file)) {
			problems.push(`cannot resolve pair ${left.file} and ${right.file}`);
			continue;
		}
		const matching = ignores.filter(
			(ignore) =>
				(ignore.path === left.file && ignore.line === left.startLine - 1) ||
				(ignore.path === right.file && ignore.line === right.startLine - 1)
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
export function checkIsDryFile(path: string, root = "."): Result<boolean, Error> {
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
			// eslint-disable-next-line sonarjs/no-os-command-from-path -- the developer's own git, as every repo script uses
			"git",
			["ls-files", "--cached", "--others", "--exclude-standard", "--", directory],
			{ encoding: "utf8" }
		)
	).map((listing) => [...new Set(listing.split("\n"))].filter((path) => path !== "" && existsSync(path)));
}

function readSources(paths: string[], prefix = ""): Result<Source[], Error> {
	return attempt(() =>
		paths.map((path) => ({ path: path.slice(prefix.length), text: readFileSync(path, "utf8") }))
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

function changedIn(listFile: string, prefix: string): Result<Set<string>, Error> {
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

function runCrap(argument: string, changedList: string | undefined): Result<number, Error> {
	const packageDirectory = packageDirectoryOf(argument);
	const prefix = `${packageDirectory}/`;
	const only = changedList === undefined ? ok(undefined) : changedIn(changedList, prefix);
	return trackedFiles(packageDirectory)
		.andThen((paths) =>
			readSources(
				paths.filter((path) => /\.tsx?$/.test(path) && !/\.(test|d)\.tsx?$/.test(path)),
				prefix
			)
		)
		.andThen((sources) =>
			attempt(() => readFileSync(join(packageDirectory, ".metrics/crap.edn"), "utf8"))
				.andThen((edn) => parseCrapEdn(edn))
				.andThen((entries) =>
					only.map((changed) => report(checkCrap(entries, sources, CRAP_THRESHOLD, changed)))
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
		const found = packages.find((entry) => entry.dir === packageDirectoryOf(argument));
		if (found === undefined) {
			console.error(`Unknown package: ${argument}`);
			return USAGE;
		}
		console.log(found.roots.join(" "));
		return 0;
	});
}

function main([command, argument, changedList]: string[]): Result<number, Error> {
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
