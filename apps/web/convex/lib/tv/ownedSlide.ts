import { asyncMap } from "convex-helpers";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";

import { deleteIfUnheld } from "./boardUpload.ts";
import {
	type OwnedSlide,
	type NamedOwner,
	removeOwnerSlides,
	sameOwnedSlide,
	upsertOwnedSlide,
} from "./configEdits.ts";
import {
	fitsPack,
	isAwaitingMigration,
	isPackSizeOk,
	packAssets,
	readConfig,
	writeConfig,
} from "./configStore.ts";
import type { TvConfig } from "./configXml.ts";
import { TV_LIMITS } from "./constants.ts";
import type { EventFontKey } from "./eventSlideFiles.ts";
import { htmlBytes } from "./htmlBytes.ts";
import { htmlTotal } from "./slideChecks.ts";
import { putFile } from "./slideFiles.ts";

// What a slide owner (an event, or a chat suggestion) puts in the pack: plan
// what fits, store files, commit, remove. Every file here carries its owner
// (`tvAssets.sourceEventId` or `sourceSuggestionId`). The owner's own rules
// (when it is on, what its page says) live with it, in eventSlideSource.ts.

type Database = QueryCtx["db"];

/** Page, two fonts, picture, and room for a stale picture a commit replaces. */
const OWNED_FILES_MAX = 8;

export type SlideOwner =
	| { kind: "event"; id: Id<"events"> }
	| { kind: "chat"; id: Id<"chatSuggestions"> };

export type FileSpec = {
	path: string;
	contentType: string;
	size: number;
	/** Where the render gets the bytes: an embedded font, or a copy of a blob. */
	origin: { font: EventFontKey } | { copyOf: Id<"_storage"> };
};

export type OwnedFile = {
	path: string;
	fileId: Id<"_storage">;
	size: number;
	/** The row's blob has vanished from storage: it counts as missing, so the render stores it again. */
	isGone: boolean;
};

/** A page and its files, as one build of a slide. */
export type Built = {
	html: string;
	files: FileSpec[];
	isPictureDropped: boolean;
};

export type SlideProposal = {
	owner: SlideOwner;
	slide: OwnedSlide;
	/** The builds to try, best first; the first that fits is used. */
	builds: Built[];
};

export type OnSource = {
	kind: "on";
	owner: SlideOwner;
	slide: OwnedSlide;
	html: string;
	files: FileSpec[];
	owned: OwnedFile[];
	/** The owner has a usable picture that did not fit: the page shows the wordmark panel instead. */
	isPictureDropped: boolean;
	/** The config already holds exactly this slide entry. */
	isListed: boolean;
};

export type PlanOutcome = { kind: "full"; reason: string } | OnSource;

export type StoredFile = {
	path: string;
	fileId: Id<"_storage">;
	size: number;
	contentType: string;
};

export type CommitOutcome = "committed" | "stale" | "full";

/** The page plus these files fit beside `others` (config.xml counts as a file). */
function fits(others: Doc<"tvAssets">[], built: Built): boolean {
	return (
		fitsPack(others.length + built.files.length + 1) &&
		htmlTotal(others) + htmlBytes(built.html) <= TV_LIMITS.htmlTotalMax &&
		isPackSizeOk([
			...others.map((asset) => asset.size),
			htmlBytes(built.html),
			...built.files.map((file) => file.size),
		])
	);
}

/** Why the slide cannot go in (a manual slide or file in its place, or a full TV), if so. */
function clash(
	config: TvConfig,
	slide: OwnedSlide,
	others: Doc<"tvAssets">[],
	built: Built
): string | undefined {
	const paths = wantedPaths(slide.src, built.files);
	const taken = others.find((asset) => paths.has(asset.path));
	if (taken) return `${taken.path} is a manual pack file`;
	const edit = upsertOwnedSlide(config, slide);
	if (!edit.isErr()) return undefined;
	return edit.error.type === "TvTooManySlides"
		? "the TV already shows the most slides it can"
		: `a manual slide has the id ${slide.id}`;
}

/** The pack rows an owner holds, at most `OWNED_FILES_MAX`. */
function ownedRows(database: Database, owner: SlideOwner) {
	return owner.kind === "event"
		? database
				.query("tvAssets")
				.withIndex("by_sourceEvent", (range) =>
					range.eq("sourceEventId", owner.id)
				)
				.take(OWNED_FILES_MAX)
		: database
				.query("tvAssets")
				.withIndex("by_sourceSuggestion", (range) =>
					range.eq("sourceSuggestionId", owner.id)
				)
				.take(OWNED_FILES_MAX);
}

/** Whether `asset` is held by `owner`. */
function isHeldBy(asset: Doc<"tvAssets">, owner: SlideOwner): boolean {
	return owner.kind === "event"
		? asset.sourceEventId === owner.id
		: asset.sourceSuggestionId === owner.id;
}

/** The owner fields a stored file takes. */
function heldBy(owner: SlideOwner) {
	return owner.kind === "event"
		? { sourceEventId: owner.id }
		: { sourceSuggestionId: owner.id };
}

/** The first build that fits beside `others`, or undefined when none does. */
function firstFit(
	others: Doc<"tvAssets">[],
	builds: Built[]
): Built | undefined {
	return builds.find((built) => fits(others, built));
}

/** What the owner should put in the pack now, from its proposal and the pack as it stands. */
export async function planOwned(
	context: QueryCtx,
	proposal: SlideProposal
): Promise<PlanOutcome> {
	const { owner, slide } = proposal;
	const { config } = await readConfig(context.db);
	const assets = await packAssets(context.db);
	const others = assets.filter((asset) => !isHeldBy(asset, owner));
	const built = firstFit(others, proposal.builds);
	if (built === undefined)
		return { kind: "full", reason: "the pack is full" };
	const reason = clash(config, slide, others, built);
	if (reason !== undefined) return { kind: "full", reason };
	const owned = await ownedRows(context.db, owner);
	const gone = await asyncMap(
		owned,
		async (row) =>
			(await context.db.system.get("_storage", row.fileId)) === null
	);
	return {
		kind: "on",
		owner,
		slide,
		html: built.html,
		files: built.files,
		isPictureDropped: built.isPictureDropped,
		owned: owned.map((row, index) => ({
			path: row.path,
			fileId: row.fileId,
			size: row.size,
			isGone: gone[index] ?? false,
		})),
		isListed: config.slides.some((other) => sameOwnedSlide(other, slide)),
	};
}

/** The pack paths of a slide: its page and its files. */
export function wantedPaths(
	source: string,
	files: readonly { path: string }[]
): Set<string> {
	return new Set([source, ...files.map((file) => file.path)]);
}

/** Each file's size by its path. */
export function sizesByPath(
	files: readonly { path: string; size: number }[]
): Map<string, number> {
	return new Map(files.map((file) => [file.path, file.size]));
}

/** Deletes the owner's rows that the wanted set does not hold, then their blobs unless another holder still has them. */
async function dropOwned(
	context: MutationCtx,
	owner: SlideOwner,
	keep: ReadonlySet<string>
): Promise<void> {
	const rows = await ownedRows(context.db, owner);
	for (const row of rows) {
		if (keep.has(row.path)) continue;
		await context.db.delete(row._id);
		await deleteIfUnheld(context, row.fileId);
	}
}

/** Every wanted path has a file of the wanted size (just stored, or already the owner's), and nothing else was stored. */
function isComplete(
	source: OnSource,
	html: string,
	stored: StoredFile[]
): boolean {
	const wanted = wantedPaths(source.slide.src, source.files);
	const sizes = sizesByPath(source.files);
	sizes.set(source.slide.src, htmlBytes(html));
	const have = new Map([
		...sizesByPath(source.owned),
		...sizesByPath(stored),
	]);
	return (
		[...wanted].every((path) => have.get(path) === sizes.get(path)) &&
		stored.every((file) => wanted.has(file.path))
	);
}

/**
 * Takes a render's stored files into the pack, when the page is still the one
 * the live slide renders to and every file is in place. Never deletes the files
 * it was handed when it refuses: the render does. A slide that no longer fits
 * is taken off the TV and reported "full".
 */
export async function commitOwned(
	context: MutationCtx,
	source: OnSource,
	html: string,
	stored: StoredFile[]
): Promise<CommitOutcome> {
	if (source.html !== html || !isComplete(source, html, stored))
		return "stale";
	const { config } = await readConfig(context.db);
	const next = upsertOwnedSlide(config, source.slide);
	if (next.isErr()) {
		await removeOwned(context, source.owner);
		return "full";
	}
	for (const file of stored)
		await putFile(context, file.path, {
			fileId: file.fileId,
			size: file.size,
			contentType: file.contentType,
			...heldBy(source.owner),
		});
	await dropOwned(
		context,
		source.owner,
		wantedPaths(source.slide.src, source.files)
	);
	await writeConfig(context, next.value, { byOwner: true });
	return "committed";
}

/** Takes the owner's slide off the TV: its config entry, then its rows (and their blobs, unless another holder has them). */
export async function removeOwned(
	context: MutationCtx,
	owner: SlideOwner
): Promise<void> {
	if (!(await removeNamedFromConfig(context, owner))) return;
	await dropOwned(context, owner, new Set());
}

/**
 * Takes the config entry of the owner a config named (the id need not be a
 * document id) off the TV. Returns false, and writes nothing, while the
 * tvSlides migration is pending.
 */
export async function removeNamedFromConfig(
	context: MutationCtx,
	owner: NamedOwner
): Promise<boolean> {
	const { config, isSaved } = await readConfig(context.db);
	if (await isAwaitingMigration(context.db, isSaved)) return false;
	const next = removeOwnerSlides(config, owner);
	if (next.slides.length !== config.slides.length)
		await writeConfig(context, next, { byOwner: true });
	return true;
}

/** The ids of every owner of this kind the TV knows of, from the config and the files; null while the tvSlides migration is pending. */
export async function ownerIdsOnTv(
	database: Database,
	kind: SlideOwner["kind"]
): Promise<Set<string> | null> {
	const { config, isSaved } = await readConfig(database);
	if (await isAwaitingMigration(database, isSaved)) return null;
	const ids = new Set<string>();
	for (const slide of config.slides) {
		const id = kind === "event" ? slide.event : slide.suggestion;
		if (id !== undefined) ids.add(id);
	}
	const assets = await packAssets(database);
	for (const asset of assets) {
		const id =
			kind === "event" ? asset.sourceEventId : asset.sourceSuggestionId;
		if (id !== undefined) ids.add(id);
	}
	return ids;
}

const LOG_NAMES: Record<SlideOwner["kind"], string> = {
	event: "tvEvents: event",
	chat: "tvChat: suggestion",
};

/** Tells the operator, in the Convex logs, that an owner's slide is not on the TV. */
export function logOffTv(owner: NamedOwner, reason: string): void {
	// oxlint-disable-next-line eslint/no-console -- the operator reads a skipped slide in the Convex logs
	console.warn(
		`${LOG_NAMES[owner.kind]} ${owner.id} is not on the TV: ${reason}`
	);
}
