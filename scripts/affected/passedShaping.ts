/* oxlint-disable max-lines -- the shaping of a package's runs is one cohesive module: its configs, setup entries, links and digests share their helpers */
/**
 * What shapes the runs of each package: its configs, setup files, schema and the
 * root files every run reads. A test's record includes these, so a change to any
 * of them ends the record.
 */
import { type Dirent, existsSync, readdirSync, readlinkSync } from "node:fs";
import path from "node:path";

import { CODE_EXTENSIONS, STYLE_EXTENSIONS } from "./graph.ts";
import {
	factsOf,
	type FileGraph,
	type FileReader,
	ownerOf,
	referencesIn,
	resolveSpecifier,
	type Shaping,
	type TestRoots,
	walk,
	walkFiles,
} from "./passedFiles.ts";
import { codeOf, LITERAL_SPECIFIER } from "./passedScan.ts";
import {
	isDirectInput,
	PACKAGE_TRIGGER_FILES,
	PACKAGE_TRIGGER_TREES,
	rootInputsOf,
} from "./shapingInputs.ts";
import {
	gitStdout,
	readTextOrUndefined,
	sha256Fields,
	valueOrUndefined,
} from "./shared.ts";
import type { WorkspacePackage } from "./workspaces.ts";

const CONFIG_PATTERN = /^(?:vite|vitest)(?:\.[\w-]+)?\.config\.[cm]?[jt]s$/;
/** The `test:` section of a config: its setup files are named there. */
const TEST_SECTION = /\btest\s*:\s*\{/;
/** Config files of a package, read for the configs they extend. */
const TSCONFIG_PATTERN = /^tsconfig[^/]*\.json$/;
/** The `extends` value of a config: one name, or an array of them. */
const EXTENDS_VALUE = /"extends"\s*:\s*("[^"\n]*"|\[[^\]]*\])/g;
const QUOTED = /"([^"\n]*)"/g;
/** Docs the planner ignores, so they shape no run. */
const DOC_ONLY_BASENAMES = new Set(["README.md", "AGENTS.md", "CHANGELOG.md"]);
/** Installed packages: one entry per package and version, named `name@version`. */
const INSTALLED_DIRECTORY = "node_modules/.bun";
/** The store under `node_modules`: its entries are listed by name, not followed as links. */
const LINK_STORE = ".bun";
function directChildren(repositoryRoot: string, directory: string): string[] {
	const entries = valueOrUndefined(() =>
		readdirSync(path.join(repositoryRoot, directory), {
			withFileTypes: true,
		})
	);
	return (entries ?? [])
		.filter((entry) => entry.isFile() || entry.isSymbolicLink())
		.map((entry) =>
			directory === "" ? entry.name : `${directory}/${entry.name}`
		);
}

function insideOf(file: string, directory: string): string {
	return directory === "" ? file : file.slice(directory.length + 1);
}

/** The package's own shaping files in `directory` ("" for the root): direct children, its test trees and the schema. */
function addPackageFiles(
	reader: FileReader,
	directory: string,
	files: Set<string>
): void {
	for (const file of directChildren(reader.graph.repositoryRoot, directory)) {
		if (isDirectInput(insideOf(file, directory))) files.add(file);
	}
	for (const tree of PACKAGE_TRIGGER_TREES) {
		for (const file of walkFiles(
			reader.graph.repositoryRoot,
			`${directory}/${tree}`
		)) {
			files.add(file);
		}
	}
	for (const file of PACKAGE_TRIGGER_FILES) {
		const inPackage = `${directory}/${file}`;
		if (factsOf(reader, inPackage) !== null) files.add(inPackage);
	}
}

function shapingFilesOf(reader: FileReader, directory: string): string[] {
	const { repositoryRoot } = reader.graph;
	const files = new Set<string>(rootInputsOf(repositoryRoot));
	if (directory !== "") addPackageFiles(reader, directory, files);
	const upstream = new Set<string>();
	for (const workspace of workspaceClosure(reader, directory)) {
		addPackageInputs(reader, workspace, upstream);
	}
	for (const file of upstream) files.add(file);
	return [...files];
}

/**
 * Files under a directory that git does not ignore: tracked and untracked.
 * Without git, every file under it, which is a superset.
 */
function listedUnder(repositoryRoot: string, directory: string): string[] {
	const stdout = gitStdout(repositoryRoot, [
		"ls-files",
		"--cached",
		"--others",
		"--exclude-standard",
		"-z",
		"--",
		directory,
	]);
	if (stdout === undefined) return walkFiles(repositoryRoot, directory);
	return stdout.split("\0").filter((file) => file !== "");
}

/** The package and its transitive workspace dependencies. */
function workspaceClosure(
	reader: FileReader,
	directory: string
): WorkspacePackage[] {
	const { workspaces } = reader.graph;
	const owner = workspaces.find((ws) => ws.dir === directory);
	if (owner === undefined) return [];
	const byName = new Map(workspaces.map((ws) => [ws.name, ws]));
	const closure = new Map<string, WorkspacePackage>([[owner.name, owner]]);
	for (const current of closure.values()) {
		for (const dependency of current.workspaceDeps) {
			const found = byName.get(dependency);
			if (found !== undefined && !closure.has(found.name)) {
				closure.set(found.name, found);
			}
		}
	}
	return [...closure.values()];
}

/**
 * Where an `extends` value of a config may point. A name of a workspace package
 * is read from that package; any other name is read from node_modules, where
 * the file may appear later, so the path itself is hashed as absent.
 */
function extendsCandidates(
	reader: FileReader,
	from: string,
	specifier: string
): string[] {
	if (specifier.startsWith(".")) {
		return [
			path.posix.normalize(
				path.posix.join(path.posix.dirname(from), specifier)
			),
		];
	}
	const parts = specifier.split("/");
	const isScoped = specifier.startsWith("@") && parts.length > 1;
	const name = isScoped ? parts.slice(0, 2).join("/") : (parts[0] ?? "");
	const subpath = parts.slice(isScoped ? 2 : 1).join("/");
	const ws = reader.graph.workspaces.find((item) => item.name === name);
	if (ws === undefined) {
		return [`node_modules/${specifier}`, `node_modules/${specifier}.json`];
	}
	if (subpath === "") return [`${ws.dir}/tsconfig.json`];
	return [`${ws.dir}/${subpath}`, `${ws.dir}/${subpath}.json`];
}

/** Adds a config's `extends` targets, and theirs in turn, to the files. */
function addExtendsChain(
	reader: FileReader,
	start: string[],
	files: Set<string>
): void {
	const { repositoryRoot } = reader.graph;
	const pending = [...start];
	for (const config of pending) {
		if (files.has(config)) continue;
		files.add(config);
		const text = readTextOrUndefined(path.join(repositoryRoot, config));
		if (text === undefined) continue;
		for (const match of text.matchAll(EXTENDS_VALUE)) {
			const value = String(match.at(1));
			for (const quoted of value.matchAll(QUOTED)) {
				pending.push(
					...extendsCandidates(reader, config, String(quoted.at(1)))
				);
			}
		}
	}
}

/** The files that some code file imports directly, memoised per graph. */
const importedByGraph = new WeakMap<FileGraph, ReadonlySet<string>>();

function importedFilesOf(graph: FileGraph): ReadonlySet<string> {
	const known = importedByGraph.get(graph);
	if (known !== undefined) return known;
	const imported = new Set<string>();
	for (const targets of graph.dependencies.values()) {
		for (const target of targets) imported.add(target);
	}
	importedByGraph.set(graph, imported);
	return imported;
}

/**
 * What a package contributes to the runs of every package that uses it: its
 * manifest, its configs with the configs they extend, and its non-code assets
 * that git does not ignore. A change to any of them can change a result, even
 * after the change has left the branch diff.
 *
 * A style file, or an asset that a code file imports, is left out: the tests
 * that reach it through an import hash it already, so a change to it ends only
 * their records. An asset that nothing imports is hashed for every test.
 */
function addPackageInputs(
	reader: FileReader,
	workspace: WorkspacePackage,
	files: Set<string>
): void {
	const { repositoryRoot } = reader.graph;
	files.add(`${workspace.dir}/package.json`);
	const configs = directChildren(repositoryRoot, workspace.dir).filter(
		(file) => TSCONFIG_PATTERN.test(path.posix.basename(file))
	);
	addExtendsChain(reader, configs, files);
	const imported = importedFilesOf(reader.graph);
	const assets = listedUnder(repositoryRoot, workspace.dir);
	for (const file of assets) {
		const extension = path.posix.extname(file);
		const isCode = CODE_EXTENSIONS.has(extension);
		const isStyle = STYLE_EXTENSIONS.has(extension);
		if (
			!isCode &&
			!isStyle &&
			!imported.has(file) &&
			!DOC_ONLY_BASENAMES.has(path.posix.basename(file))
		) {
			files.add(file);
		}
	}
}

/** The installed packages at the repository root, or undefined when there are none: nothing is recorded then. */
function installedNamesOf(repositoryRoot: string): string[] | undefined {
	const entries = valueOrUndefined(() =>
		readdirSync(path.join(repositoryRoot, INSTALLED_DIRECTORY))
	);
	return entries === undefined ? undefined : [...entries].sort();
}

/** The entries of a folder, or none when it cannot be read. */
function entriesOf(repositoryRoot: string, folder: string): Dirent[] {
	return (
		valueOrUndefined(() =>
			readdirSync(path.join(repositoryRoot, folder), {
				withFileTypes: true,
			})
		) ?? []
	);
}

/** The links directly under a folder of a node_modules: the entries that are symbolic links. */
function directLinksOf(repositoryRoot: string, folder: string): string[] {
	const links: string[] = [];
	for (const entry of entriesOf(repositoryRoot, folder)) {
		if (entry.name !== LINK_STORE && entry.isSymbolicLink()) {
			links.push(`${folder}/${entry.name}`);
		}
	}
	return links;
}

/** The links inside the scope folders (`@scope`) of a node_modules folder. */
function scopedLinksOf(repositoryRoot: string, folder: string): string[] {
	const links: string[] = [];
	for (const entry of entriesOf(repositoryRoot, folder)) {
		if (entry.name.startsWith("@") && entry.isDirectory()) {
			links.push(
				...directLinksOf(repositoryRoot, `${folder}/${entry.name}`)
			);
		}
	}
	return links;
}

/**
 * The symbolic links of a node_modules folder, scoped ones included, each with the
 * path it points to. Which installed version a name is linked to is an input: a
 * lockfile switch can move a link to a version that was already installed.
 */
function linkFieldsOf(repositoryRoot: string, nodeModules: string): string[] {
	const links = [
		...directLinksOf(repositoryRoot, nodeModules),
		...scopedLinksOf(repositoryRoot, nodeModules),
	].sort();
	return links.flatMap((link) => [
		link,
		valueOrUndefined(() => readlinkSync(path.join(repositoryRoot, link))) ??
			"unreadable",
	]);
}

/** The links of the root's node_modules and of each package's, in the closure of the package. */
function linksOf(reader: FileReader, closure: WorkspacePackage[]): string[] {
	const { repositoryRoot } = reader.graph;
	const folders = [
		"node_modules",
		...closure.map((ws) => `${ws.dir}/node_modules`),
	];
	const fields = [
		...folders.flatMap((folder) => linkFieldsOf(repositoryRoot, folder)),
		...installedLinkFieldsOf(reader),
	];
	return ["links", String(fields.length), ...fields];
}

/** The links inside the installed packages' own node_modules, read once per reader. */
const installedLinksByReader = new WeakMap<FileReader, string[]>();

/**
 * The links that an installed package makes to the others (`.bun/<name@version>/node_modules`),
 * scoped ones included. A transitive dependency is linked there, not in the root's folder.
 */
function installedLinkFieldsOf(reader: FileReader): string[] {
	const known = installedLinksByReader.get(reader);
	if (known !== undefined) return known;
	const { repositoryRoot } = reader.graph;
	const fields = entriesOf(repositoryRoot, INSTALLED_DIRECTORY)
		.filter((entry) => entry.name !== LINK_STORE && entry.isDirectory())
		.flatMap((entry) =>
			linkFieldsOf(
				repositoryRoot,
				`${INSTALLED_DIRECTORY}/${entry.name}/node_modules`
			)
		);
	// Where a package finds one that it does not declare: the hoisted links.
	fields.push(
		...linkFieldsOf(repositoryRoot, `${INSTALLED_DIRECTORY}/node_modules`)
	);
	installedLinksByReader.set(reader, fields);
	return fields;
}

/** What the installed packages show: the names in `.bun`, and the links that point to them. */
type InstalledState = {
	names: string[];
	links: string[];
};

function buildShaping(
	reader: FileReader,
	files: string[],
	setupRoots: string[],
	installed: InstalledState
): Shaping {
	const environmentNames = new Set<string>();
	for (const file of files) {
		const scan = factsOf(reader, file)?.scan;
		if (scan === undefined) continue;
		for (const name of scan.environmentNames) environmentNames.add(name);
	}
	const entries = files.flatMap((file) => [
		file,
		factsOf(reader, file)?.hash ?? "absent",
	]);
	return {
		files,
		digest: sha256Fields([
			"shaping",
			String(files.length),
			...entries,
			"installed",
			String(installed.names.length),
			...installed.names,
			...installed.links,
		]),
		environmentNames: [...environmentNames],
		setupRoots,
	};
}

/** What shapes the runs of a package, memoised per reader. Undefined when a config cannot be read or a setup entry names nothing. */
function shapingOf(reader: FileReader, directory: string): Shaping | undefined {
	if (reader.shapingCache.has(directory)) {
		return reader.shapingCache.get(directory);
	}
	const listed = shapingFilesOf(reader, directory);
	const configs = listed.filter((file) =>
		CONFIG_PATTERN.test(path.posix.basename(file))
	);
	const configWalk = walk(reader, configs, false);
	const configClosure = configWalk && new Set(configWalk.names);
	const names = installedNamesOf(reader.graph.repositoryRoot);
	const links = linksOf(reader, workspaceClosure(reader, directory));
	const setupFiles = setupFilesOf(reader, configs);
	const built =
		configClosure === undefined ||
		names === undefined ||
		setupFiles === undefined
			? undefined
			: buildShaping(
					reader,
					[...new Set([...listed, ...configClosure])].sort(),
					[
						...setupFiles,
						...configs.flatMap((config) =>
							setupReferencesOf(reader, config)
						),
					],
					{ names, links }
				);
	reader.shapingCache.set(directory, built);
	return built;
}

/**
 * The files that a package's test configs reach: the configs, what they import, and the
 * files that their test section names (setup files, aliases), and what the setup files
 * import. Only the setup entries are followed: the section also names files of the app.
 * A change to any of them changes every run of the package. Undefined when a file cannot
 * be read, or when a `setupFiles` or `globalSetup` entry names no file and no installed
 * package.
 */
export function configClosureOf(
	reader: FileReader,
	directory: string
): string[] | undefined {
	const configs = shapingFilesOf(reader, directory).filter(
		(file) =>
			path.posix.dirname(file) === directory &&
			CONFIG_PATTERN.test(path.posix.basename(file))
	);
	const setupFiles = setupFilesOf(reader, configs);
	if (setupFiles === undefined) return undefined;
	const named = configs.flatMap((config) =>
		filesNamedIn(
			reader,
			config,
			testSectionOf(factsOf(reader, config)?.source ?? "")
		)
	);
	const configWalk = walk(reader, configs, false)?.names;
	return configWalk === undefined
		? undefined
		: [
				...new Set([
					...configWalk,
					...named,
					...importsOf(reader, setupFiles),
				]),
			].sort();
}

/** The files that a config's text names as literals. A directory does not stand for its index file. */
function filesNamedIn(
	reader: FileReader,
	config: string,
	text: string
): string[] {
	const named: string[] = [];
	for (const match of text.matchAll(LITERAL_SPECIFIER)) {
		const literal = match[2];
		const file = resolveSpecifier(reader, config, literal);
		const asDirectory = `${path.posix.join(path.posix.dirname(config), literal)}/`;
		if (file !== undefined && !file.startsWith(asDirectory))
			named.push(file);
	}
	return named;
}

/** The files and everything they import, along the exact import edges that the planner follows. */
function importsOf(reader: FileReader, files: readonly string[]): string[] {
	const reached = new Set(files);
	for (const file of reached) {
		const imported = reader.graph.dependencies.get(file) ?? [];
		for (const target of imported) reached.add(target);
	}
	return [...reached];
}

/** The text of a config's `test: { … }` block, braces included; empty when it has none. */
function testSectionOf(source: string): string {
	const match = TEST_SECTION.exec(source);
	if (match === null) return "";
	const open = match.index + match[0].length - 1;
	let depth = 0;
	for (let index = open; index < source.length; index += 1) {
		const character = source.charAt(index);
		if (character === "{") depth += 1;
		if (character === "}") {
			depth -= 1;
			if (depth === 0) return source.slice(open, index + 1);
		}
	}
	return source.slice(open);
}

const SETUP_MENTION = /\b(?:setupFiles|globalSetup)\b/g;
const SETUP_ARRAY = /\b(?:setupFiles|globalSetup)\s*:\s*\[/g;
const SETUP_STRING =
	/\b(?:setupFiles|globalSetup)\s*:\s*("[^"\n]+"|'[^'\n]+'|`[^`\n]+`)/g;
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const ONE_LITERAL = /^(["'`])[^"'`\n]+\1$/;
const CALL_HEAD = /^(?:new\s+)?[\w$.]+\(/;

/** True when the expression is one call, up to its own closing parenthesis. */
function isOneCall(expression: string): boolean {
	const head = CALL_HEAD.exec(expression);
	if (head === null) return false;
	let depth = 0;
	for (
		let index = head[0].length - 1;
		index < expression.length;
		index += 1
	) {
		const character = expression.charAt(index);
		if (character === "(") depth += 1;
		if (character === ")") depth -= 1;
		if (depth === 0) return index === expression.length - 1;
	}
	return false;
}

/** The text between `start` and the bracket that closes it, or the rest of the text. */
function bracketBody(source: string, start: number): string {
	let depth = 0;
	for (let index = start; index < source.length; index += 1) {
		const character = source.charAt(index);
		if (character === "[") depth += 1;
		if (character === "]") {
			if (depth === 0) return source.slice(start, index);
			depth -= 1;
		}
	}
	return source.slice(start);
}

/** The parts of a list at its top-level commas. */
function topLevelParts(body: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let current = "";
	for (const character of body) {
		if (character === "(" || character === "[" || character === "{")
			depth += 1;
		if (character === ")" || character === "]" || character === "}")
			depth -= 1;
		if (character === "," && depth === 0) {
			parts.push(current);
			current = "";
		} else {
			current += character;
		}
	}
	parts.push(current);
	return parts.map((part) => part.trim()).filter((part) => part !== "");
}

/** The one string literal of an expression that is a literal or a call; null for any other expression. */
function onlyLiteralOf(expression: string): string | null {
	if (!ONE_LITERAL.test(expression) && !isOneCall(expression)) return null;
	const literals = [...expression.matchAll(LITERAL_SPECIFIER)];
	const value = literals.length === 1 ? literals[0]?.[2] : undefined;
	return value === undefined || value.includes("${") ? null : value;
}

/**
 * The string an entry of a setup list names: the literal itself, the value of a constant
 * it refers to, or the literal of a call such as `fileURLToPath(new URL(…))`. Null for
 * any other entry, a choice between two files for example.
 */
function literalOfEntry(entry: string, code: string): string | null {
	if (!IDENTIFIER.test(entry)) return onlyLiteralOf(entry);
	const declaration = new RegExp(
		`\\b(?:const|let|var)\\s+${entry.replaceAll("$", "\\$")}\\s*=\\s*([^;]+)`
	).exec(code);
	return declaration?.[1] === undefined
		? null
		: onlyLiteralOf(declaration[1].trim());
}

/**
 * The literal each `setupFiles` or `globalSetup` entry of a config's code names; null for
 * an entry that names none. A mention in a form this does not read counts as one more null.
 */
function setupEntriesOf(code: string): (string | null)[] {
	const entries: (string | null)[] = [];
	const lists = [...code.matchAll(SETUP_ARRAY)];
	for (const match of lists) {
		const start = match.index + match[0].length;
		const parts = topLevelParts(bracketBody(code, start));
		for (const part of parts) entries.push(literalOfEntry(part, code));
	}
	const strings = [...code.matchAll(SETUP_STRING)];
	for (const match of strings) entries.push(onlyLiteralOf(match[1]));
	const mentions = [...code.matchAll(SETUP_MENTION)].length;
	if (mentions !== lists.length + strings.length) entries.push(null);
	return entries;
}

/** True when a setup entry names a package installed for the package or the root. */
function namesInstalledPackage(
	reader: FileReader,
	config: string,
	literal: string
): boolean {
	if (literal.startsWith(".") || literal.startsWith("/")) return false;
	const segments = literal.split("/");
	const name = literal.startsWith("@")
		? segments.slice(0, 2).join("/")
		: (segments[0] ?? "");
	const root = reader.graph.repositoryRoot;
	return [
		path.join(root, "node_modules", name),
		path.join(root, path.posix.dirname(config), "node_modules", name),
	].some((candidate) => existsSync(candidate));
}

/** True when a module that a config imports holds setup entries: they reach the config in a way that is not read. */
function importsSetupEntries(
	reader: FileReader,
	configs: readonly string[]
): boolean {
	const own = new Set(configs);
	return importsOf(reader, configs).some((file) => {
		const source = factsOf(reader, file)?.source ?? "";
		if (own.has(file) || source.search(SETUP_MENTION) === -1) return false;
		const code = codeOf(source, file);
		return code === undefined || code.search(SETUP_MENTION) !== -1;
	});
}

/**
 * The repository files that the configs' `setupFiles` and `globalSetup` entries name.
 * Undefined when an entry names no file and no installed package: nobody can say then
 * what the runs load.
 */
function setupFilesOf(
	reader: FileReader,
	configs: readonly string[]
): string[] | undefined {
	if (importsSetupEntries(reader, configs)) return undefined;
	const files: string[] = [];
	for (const config of configs) {
		const code = codeOf(factsOf(reader, config)?.source ?? "", config);
		if (code === undefined) return undefined;
		const entries = setupEntriesOf(code);
		for (const literal of entries) {
			if (literal === null) return undefined;
			const file = resolveSpecifier(reader, config, literal);
			if (file !== undefined) files.push(file);
			else if (!namesInstalledPackage(reader, config, literal))
				return undefined;
		}
	}
	return files;
}

/** The setup and alias files named in a config's test section. */
function setupReferencesOf(reader: FileReader, config: string): string[] {
	const source = factsOf(reader, config)?.source ?? "";
	const start = source.search(TEST_SECTION);
	const section = start === -1 ? source : source.slice(start);
	return referencesIn(reader, config, section);
}

/**
 * The manifests and tsconfig files of the workspace packages that a test outside
 * every package reaches (a script), with those of the packages they depend on. A
 * script runs against these, so a change to one ends its pass.
 */
function importedManifestsOf(reader: FileReader, testFile: string): string[] {
	const { repositoryRoot, workspaces } = reader.graph;
	const reached = walk(reader, [testFile], true)?.names ?? [];
	const owners = new Map<string, WorkspacePackage>();
	for (const file of reached) {
		const owner = ownerOf(file, workspaces);
		if (owner !== undefined) owners.set(owner.dir, owner);
	}
	const files = new Set<string>();
	for (const owner of owners.values()) {
		for (const workspace of workspaceClosure(reader, owner.dir)) {
			files.add(`${workspace.dir}/package.json`);
			const configs = directChildren(
				repositoryRoot,
				workspace.dir
			).filter((file) =>
				TSCONFIG_PATTERN.test(path.posix.basename(file))
			);
			for (const config of configs) files.add(config);
			addExtendsChain(reader, configs, files);
		}
	}
	return [...files].sort();
}

/** The shaping of a test outside every package, with the manifests of the packages it imports. */
function withImportedManifests(
	reader: FileReader,
	testFile: string,
	shaping: Shaping
): Shaping {
	const manifests = importedManifestsOf(reader, testFile);
	const entries = manifests.flatMap((file) => [
		file,
		factsOf(reader, file)?.hash ?? "absent",
	]);
	return {
		...shaping,
		files: [...new Set([...shaping.files, ...manifests])].sort(),
		digest: sha256Fields([
			"shaping",
			shaping.digest,
			"imported",
			String(manifests.length),
			...entries,
		]),
	};
}

/** The roots of a test and the shaping of its package. Undefined when either cannot be read. */
export function testRootsOf(
	reader: FileReader,
	testFile: string
): TestRoots | undefined {
	const owner = ownerOf(testFile, reader.graph.workspaces);
	const directory = owner?.dir ?? "";
	const ownShaping = shapingOf(reader, directory);
	if (ownShaping === undefined) return undefined;
	const shaping =
		owner === undefined
			? withImportedManifests(reader, testFile, ownShaping)
			: ownShaping;
	return { directory, shaping, roots: [testFile, ...shaping.setupRoots] };
}
