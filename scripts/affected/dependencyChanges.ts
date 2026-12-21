/**
 * Which workspaces a dependency change reaches. A dependency bump edits `bun.lock`, and
 * the root `package.json` when the version is in the catalog, and a file in `patches/` when
 * we patch the package. These files shape every package, but the lockfile says which installed packages each workspace uses: only the
 * workspaces whose packages changed can have new test results. The answer is undefined
 * when the change cannot be attributed, and then every package runs.
 */
import path from "node:path";

import { ROOT_TRIGGER_TREES } from "./shapingInputs.ts";
import {
	gitStdout,
	parseJsonOrUndefined,
	readTextOrUndefined,
	valueOrUndefined,
} from "./shared.ts";

export const LOCKFILE = "bun.lock";
const ROOT_MANIFEST = "package.json";
const PATCHES = "patches/";
/** The lockfile's name for the root workspace. */
const ROOT_WORKSPACE = "";
const DEPENDENCY_FIELDS = [
	"dependencies",
	"devDependencies",
	"optionalDependencies",
	"peerDependencies",
] as const;
/** What the lockfile resolves into its packages: a change here shows there. */
const RESOLVED_FIELDS: ReadonlySet<string> = new Set([
	"catalog",
	"catalogs",
	"overrides",
]);
const LOCKED_FIELDS: ReadonlySet<string> = new Set([
	...RESOLVED_FIELDS,
	"workspaces",
	"packages",
	"patchedDependencies",
]);

type JsonObject = Record<string, unknown>;

type LockedPackage = { id: string; dependencies: string[] };

type Lockfile = {
	/** Everything that no single workspace owns, as text, such as the format version. */
	shared: string;
	workspaces: Map<string, { name: string; dependencies: string[] }>;
	packages: Map<string, LockedPackage>;
	/** The patch file of each patched `name@version`. */
	patches: Map<string, string>;
};

/** The text of a file at one side of the change, or undefined when it has none there. */
export type TextReader = (file: string) => string | undefined;

function isObject(value: unknown): value is JsonObject {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function withoutFields(source: JsonObject, fields: ReadonlySet<string>) {
	return Object.fromEntries(
		Object.entries(source).filter(([field]) => !fields.has(field))
	);
}

/** The names that a workspace or a locked package declares, in any dependency field. */
function dependencyNamesOf(source: JsonObject): string[] {
	const names = DEPENDENCY_FIELDS.flatMap((field) => {
		const declared = source[field];
		return isObject(declared) ? Object.keys(declared) : [];
	});
	return [...new Set(names)].sort();
}

function patchesOf(parsed: JsonObject): Map<string, string> | undefined {
	const { patchedDependencies = {} } = parsed;
	if (!isObject(patchedDependencies)) return undefined;
	const patches = new Map<string, string>();
	for (const [patched, file] of Object.entries(patchedDependencies)) {
		if (typeof file !== "string") return undefined;
		patches.set(patched, file);
	}
	return patches;
}

/** The top-level fields of the lockfile, or undefined when it is missing or has another shape. */
function lockfileFieldsOf(read: TextReader):
	| {
			shared: string;
			workspaces: JsonObject;
			packages: JsonObject;
			patches: Map<string, string>;
	  }
	| undefined {
	const text = read(LOCKFILE);
	if (text === undefined) return undefined;
	const parsed = valueOrUndefined(() => Bun.JSONC.parse(text));
	if (!isObject(parsed)) return undefined;
	const { workspaces, packages } = parsed;
	const patches = patchesOf(parsed);
	if (!isObject(workspaces) || !isObject(packages) || patches === undefined) {
		return undefined;
	}
	return {
		shared: JSON.stringify(withoutFields(parsed, LOCKED_FIELDS)),
		workspaces,
		packages,
		patches,
	};
}

function lockedWorkspacesOf(
	workspaces: JsonObject
): Lockfile["workspaces"] | undefined {
	const found: Lockfile["workspaces"] = new Map();
	for (const [directory, workspace] of Object.entries(workspaces)) {
		if (!isObject(workspace) || typeof workspace.name !== "string") {
			return undefined;
		}
		found.set(directory, {
			name: workspace.name,
			dependencies: dependencyNamesOf(workspace),
		});
	}
	return found;
}

function lockedPackagesOf(
	packages: JsonObject,
	patches: ReadonlyMap<string, string>,
	read: TextReader
): Lockfile["packages"] | undefined {
	const found: Lockfile["packages"] = new Map();
	for (const [key, entry] of Object.entries(packages)) {
		if (!Array.isArray(entry)) return undefined;
		const patch = patches.get(String(entry[0]));
		const patchText = patch === undefined ? undefined : read(patch);
		const metadata = entry.find((part) => isObject(part)) ?? {};
		found.set(key, {
			id: JSON.stringify([entry, patchText ?? null]),
			dependencies: dependencyNamesOf(metadata),
		});
	}
	return found;
}

function parseLockfile(read: TextReader): Lockfile | undefined {
	const fields = lockfileFieldsOf(read);
	if (fields === undefined) return undefined;
	const { shared, patches } = fields;
	const workspaces = lockedWorkspacesOf(fields.workspaces);
	const packages = lockedPackagesOf(fields.packages, patches, read);
	return workspaces === undefined || packages === undefined
		? undefined
		: { shared, patches, workspaces, packages };
}

/** The package names in a key: `@babel/core/semver` holds `@babel/core` and `semver`. */
function namesInKey(key: string): string[] {
	const names: string[] = [];
	let scope = "";
	for (const part of key.split("/")) {
		if (part.startsWith("@")) {
			scope = `${part}/`;
			continue;
		}
		names.push(`${scope}${part}`);
		scope = "";
	}
	return names;
}

/** The key that `name` resolves to from inside `from`: the nearest nested copy, else the shared one. */
function resolvedKeyOf(
	lockfile: Lockfile,
	from: string,
	name: string
): string | undefined {
	const parents = namesInKey(from);
	for (let depth = parents.length; depth >= 0; depth -= 1) {
		const key = [...parents.slice(0, depth), name].join("/");
		if (lockfile.packages.has(key)) return key;
	}
	return undefined;
}

/** The link from one package to another that it declares: the key it resolves to, and its text. */
function linkOf(
	lockfile: Lockfile,
	from: { key: string; id: string },
	name: string
): { key: string | undefined; text: string } {
	const key = resolvedKeyOf(lockfile, from.key, name);
	const target = key === undefined ? undefined : lockfile.packages.get(key);
	return { key, text: `${from.id} ${name} ${target?.id ?? "absent"}` };
}

/**
 * The installed packages that a workspace uses, directly or not, as one line per link from
 * a package to one that it declares. Other workspaces count as a link only: a change in
 * their own packages reaches this one through the workspace graph.
 */
function lockedLinksOf(
	lockfile: Lockfile,
	directory: string
): string | undefined {
	const workspace = lockfile.workspaces.get(directory);
	if (workspace === undefined) return undefined;
	const links = new Set<string>();
	const reached = new Map<string, LockedPackage>([
		[workspace.name, { id: "", dependencies: workspace.dependencies }],
	]);
	const visited = new Set(
		[...lockfile.workspaces.values()].map(({ name }) => name)
	);
	for (const [from, { id, dependencies }] of reached) {
		for (const name of dependencies) {
			const { key, text } = linkOf(lockfile, { key: from, id }, name);
			links.add(text);
			if (key === undefined || visited.has(key)) continue;
			visited.add(key);
			const target = lockfile.packages.get(key);
			if (target !== undefined) reached.set(key, target);
		}
	}
	return [...links].sort().join("\n");
}

/** The root manifest without the fields that the lockfile accounts for, as text. */
function unresolvedManifestOf(read: TextReader): string | undefined {
	const text = read(ROOT_MANIFEST);
	const parsed = text === undefined ? undefined : parseJsonOrUndefined(text);
	if (!isObject(parsed)) return undefined;
	const { workspaces, ...others } = parsed;
	return JSON.stringify({
		...withoutFields(others, LOCKED_FIELDS),
		workspaces: isObject(workspaces)
			? withoutFields(workspaces, RESOLVED_FIELDS)
			: workspaces,
	});
}

/** The directories of the workspaces whose installed packages differ, or undefined when the difference reaches all. */
function changedWorkspacesBetween(
	before: Lockfile,
	now: Lockfile
): string[] | undefined {
	if (before.shared !== now.shared) return undefined;
	const changed = [...now.workspaces.keys()].filter(
		(directory) =>
			lockedLinksOf(before, directory) !== lockedLinksOf(now, directory)
	);
	const doesReachAll = changed.some(
		(directory) =>
			directory === ROOT_WORKSPACE ||
			ROOT_TRIGGER_TREES.includes(directory)
	);
	return doesReachAll ? undefined : changed;
}

function isDependencyFile(file: string): boolean {
	return file === LOCKFILE || file.startsWith(PATCHES);
}

/**
 * The workspaces that a dependency change reaches, and the root files that it accounts
 * for. Undefined when no lockfile or patch changed, when the lockfile is unreadable on one
 * side, or when the change reaches every package.
 */
export function attributedDependencyChange(
	repositoryRoot: string,
	touched: readonly string[],
	readBase: TextReader | undefined
): { directories: string[]; files: ReadonlySet<string> } | undefined {
	if (
		readBase === undefined ||
		!touched.some((file) => isDependencyFile(file))
	) {
		return undefined;
	}
	function readNow(file: string) {
		return readTextOrUndefined(path.join(repositoryRoot, file));
	}
	const before = parseLockfile(readBase);
	const now = parseLockfile(readNow);
	if (before === undefined || now === undefined) return undefined;
	const directories = changedWorkspacesBetween(before, now);
	if (directories === undefined) return undefined;
	const files = new Set([
		LOCKFILE,
		...before.patches.values(),
		...now.patches.values(),
	]);
	// A catalog edit without a new lockfile is not installed yet: nothing accounts for it.
	const manifest = unresolvedManifestOf(readNow);
	if (
		touched.includes(LOCKFILE) &&
		manifest !== undefined &&
		manifest === unresolvedManifestOf(readBase)
	) {
		files.add(ROOT_MANIFEST);
	}
	return { directories, files };
}

/** Reads files as they were where the branch left `baseReference`, the commit that the changes are counted from. */
export function baseReaderOf(
	repositoryRoot: string,
	baseReference: string
): TextReader {
	const base = gitStdout(repositoryRoot, [
		"merge-base",
		baseReference,
		"HEAD",
	])?.trim();
	return (file) =>
		base === undefined || base === ""
			? undefined
			: gitStdout(repositoryRoot, ["show", `${base}:${file}`]);
}
