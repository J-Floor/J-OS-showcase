/**
 * The installed packages that a package's test closure uses, as the pass record hashes them.
 * Only the packages that the manifests declare, and the packages that those reach through
 * their links, are hashed. An installed package that nothing uses (left behind by an older
 * install) changes nothing, so two checkouts of the same commit match.
 */
import { type Dirent, lstatSync, readdirSync, readlinkSync } from "node:fs";
import path from "node:path";

import type { FileReader } from "./passedFiles.ts";
import {
	parseJsonOrUndefined,
	readTextOrUndefined,
	valueOrUndefined,
} from "./shared.ts";
import type { WorkspacePackage } from "./workspaces.ts";

/** The store of installed packages: one folder per package and version, `name@version`. */
const INSTALLED_DIRECTORY = "node_modules/.bun";
/** The hoisted links of the store: links to the packages that the other packages do not declare. */
const HOISTED_DIRECTORY = `${INSTALLED_DIRECTORY}/node_modules`;
/** The entry of the store that is not a package. */
const LINK_STORE = ".bun";
const DECLARING_FIELDS = [
	"dependencies",
	"devDependencies",
	"optionalDependencies",
	"peerDependencies",
] as const;

/** The links of each folder, read once per reader: several packages ask for the same folders. */
const linksByReader = new WeakMap<FileReader, Map<string, string[]>>();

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

/** The symbolic links directly inside a folder, as paths relative to the repository. */
function symlinksIn(repositoryRoot: string, folder: string): string[] {
	return entriesOf(repositoryRoot, folder)
		.filter((entry) => entry.isSymbolicLink())
		.map((entry) => `${folder}/${entry.name}`);
}

/**
 * The links of a node_modules folder, scoped ones included: the symbolic links directly inside
 * it and inside its scope folders (`@scope`). Sorted; read once per reader.
 */
function linksUnder(reader: FileReader, folder: string): string[] {
	const { repositoryRoot } = reader.graph;
	const known = linksByReader.get(reader) ?? new Map<string, string[]>();
	linksByReader.set(reader, known);
	const cached = known.get(folder);
	if (cached !== undefined) return cached;
	const links: string[] = [];
	for (const entry of entriesOf(repositoryRoot, folder)) {
		if (entry.name === LINK_STORE) continue;
		const inside = `${folder}/${entry.name}`;
		if (entry.isSymbolicLink()) {
			links.push(inside);
		} else if (entry.name.startsWith("@") && entry.isDirectory()) {
			links.push(...symlinksIn(repositoryRoot, inside));
		}
	}
	links.sort();
	known.set(folder, links);
	return links;
}

/** The names that a folder's package.json declares, in any dependency field. */
function declaredNamesOf(repositoryRoot: string, folder: string): string[] {
	const text = readTextOrUndefined(
		path.join(repositoryRoot, folder, "package.json")
	);
	const parsed = text === undefined ? undefined : parseJsonOrUndefined(text);
	if (typeof parsed !== "object" || parsed === null) return [];
	const names = new Set<string>();
	for (const field of DECLARING_FIELDS) {
		const block = (parsed as Record<string, unknown>)[field];
		if (typeof block === "object" && block !== null) {
			for (const name of Object.keys(block)) names.add(name);
		}
	}
	return [...names].sort();
}

/** The path a link points to, as written. */
function rawTargetOf(repositoryRoot: string, link: string): string {
	return (
		valueOrUndefined(() => readlinkSync(path.join(repositoryRoot, link))) ??
		"unreadable"
	);
}

/** The target as a field shows it: an absolute path inside the repository is made relative to it. */
function shownTargetOf(repositoryRoot: string, target: string): string {
	if (!path.isAbsolute(target)) return target;
	const relative = path.relative(repositoryRoot, target);
	return relative.startsWith("..") ? target : relative;
}

/**
 * The segments of a link's target inside the store (`node_modules/.bun`), or undefined when it
 * points elsewhere. The first segment is the package's key, or `node_modules` for a hoisted link.
 */
function storeSegmentsOf(
	repositoryRoot: string,
	link: string,
	target: string
): string[] | undefined {
	if (target === "unreadable") return undefined;
	const store = path.join(repositoryRoot, INSTALLED_DIRECTORY);
	const resolved = path.resolve(repositoryRoot, path.dirname(link), target);
	const inside = path.relative(store, resolved);
	const isOutside =
		inside === "" ||
		inside === ".." ||
		inside.startsWith(`..${path.sep}`) ||
		path.isAbsolute(inside);
	if (isOutside) return undefined;
	return inside.split(path.sep);
}

/** The links that the walk has seen, each queued once, and the fields it has read. */
type Walk = {
	fields: Map<string, string>;
	queued: Set<string>;
	queue: string[];
	reached: Set<string>;
};

function enqueue(walk: Walk, link: string): void {
	if (walk.queued.has(link)) return;
	walk.queued.add(link);
	walk.queue.push(link);
}

/** The names a closure declares, each as the link that it should be at, or its field when there is no link. */
function seedLinks(
	walk: Walk,
	reader: FileReader,
	closure: readonly WorkspacePackage[]
): void {
	const { repositoryRoot } = reader.graph;
	for (const folder of ["", ...closure.map((ws) => ws.dir)]) {
		for (const name of declaredNamesOf(repositoryRoot, folder)) {
			const link =
				folder === ""
					? `node_modules/${name}`
					: `${folder}/node_modules/${name}`;
			const stats = valueOrUndefined(() =>
				lstatSync(path.join(repositoryRoot, link))
			);
			if (stats === undefined) walk.fields.set(link, "absent");
			else if (stats.isSymbolicLink()) enqueue(walk, link);
			else walk.fields.set(link, "unlinked");
		}
	}
}

/** What a link points at: its field, and the store segments of its target. Per reader: many closures visit one link. */
type LinkTarget = { field: string; segments: string[] | undefined };
const targetsByReader = new WeakMap<FileReader, Map<string, LinkTarget>>();

function targetOf(reader: FileReader, link: string): LinkTarget {
	const { repositoryRoot } = reader.graph;
	let known = targetsByReader.get(reader);
	if (known === undefined) {
		known = new Map();
		targetsByReader.set(reader, known);
	}
	const hit = known.get(link);
	if (hit !== undefined) return hit;
	const target = rawTargetOf(repositoryRoot, link);
	const found: LinkTarget = {
		field: shownTargetOf(repositoryRoot, target),
		segments: storeSegmentsOf(repositoryRoot, link, target),
	};
	known.set(link, found);
	return found;
}

/** Reads one queued link: its field, and the links of the package it points into. */
function visit(walk: Walk, reader: FileReader, link: string): void {
	const { field, segments } = targetOf(reader, link);
	walk.fields.set(link, field);
	if (segments === undefined || segments.length === 0) return;
	const [first, ...rest] = segments;
	if (first === "node_modules") {
		const hoisted = rest[0]?.startsWith("@")
			? rest.slice(0, 2)
			: rest.slice(0, 1);
		if (hoisted.length > 0) {
			enqueue(walk, `${HOISTED_DIRECTORY}/${hoisted.join("/")}`);
		}
	} else if (!walk.reached.has(first)) {
		walk.reached.add(first);
		for (const next of linksUnder(
			reader,
			`${INSTALLED_DIRECTORY}/${first}/node_modules`
		)) {
			enqueue(walk, next);
		}
	}
}

/**
 * The fields that say which installed packages the closure uses, as flat `[link, target]` pairs
 * sorted by link. Undefined when `node_modules/.bun` is missing: nothing is recorded then.
 *
 * Seeds: each name that a package in the closure declares (the root and each workspace package),
 * at `<folder>/node_modules/<name>`; a name without a link is the field "absent". From each link
 * into a package of the store, the links of that package's own node_modules are used too, and
 * their targets in turn.
 *
 * The hoisted links (the store's own node_modules) are not read. Each of them is a fallback for a
 * package that uses another one without declaring it, and `bun install` does not choose the same
 * version every time: two installs of one lockfile differ there.
 */
export function installedFieldsOf(
	reader: FileReader,
	closure: readonly WorkspacePackage[]
): string[] | undefined {
	const { repositoryRoot } = reader.graph;
	if (
		valueOrUndefined(() =>
			readdirSync(path.join(repositoryRoot, INSTALLED_DIRECTORY))
		) === undefined
	) {
		return undefined;
	}
	const walk: Walk = {
		fields: new Map(),
		queued: new Set(),
		queue: [],
		reached: new Set(),
	};
	seedLinks(walk, reader, closure);
	for (const link of walk.queue) visit(walk, reader, link);
	return [...walk.fields]
		.sort(([left], [right]) => (left < right ? -1 : 1))
		.flat();
}
