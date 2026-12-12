/* oxlint-disable eslint/max-lines -- the board's config.xml pack surface (slides, config, save, reads) in one cohesive module */
// Board-only reads and edits of the TV's config.xml pack. `tv.ts` keeps the
// legacy tvSlides API (removed in a cleanup PR) and the TV devices.
import { invariant } from "@j-os/result";
import { asyncMap } from "convex-helpers";
import { v } from "convex/values";

import type { MutationCtx, QueryCtx } from "./_generated/server";
import { entityKey } from "./lib/activity/entry.ts";
import { fieldChanges, fieldNames } from "./lib/activity/fieldEdits.ts";
import { logActivity } from "./lib/activity/log.ts";
import { can } from "./lib/functions.ts";
import { refuse, unwrap } from "./lib/result.ts";
import {
	appendSlide,
	eventSlideProblems,
	isEventSlide,
	missingSources,
	moveSlide,
	nextSlideId,
	removeSlide,
	reorderSlides,
	setSlideFields,
} from "./lib/tv/configEdits.ts";
import {
	editConfig,
	isAwaitingMigration,
	packAssets,
	readConfig,
	vanishedAssetPaths,
} from "./lib/tv/configStore.ts";
import {
	describeProblem,
	parseConfigXml,
	serializeConfig,
	type TvConfig,
	type TvConfigSlide,
} from "./lib/tv/configXml.ts";
import { TV_LIMITS } from "./lib/tv/constants.ts";
import { isAssetPath } from "./lib/tv/packPaths.ts";
import { readTvConfig } from "./lib/tv/queries.ts";
import { checkDuration, cleanTitle } from "./lib/tv/slideChecks.ts";
import { assetAt, checkReplacement, putFile } from "./lib/tv/slideFiles.ts";

const slideKind = v.union(v.literal("image"), v.literal("html"));

/** Runs a board edit of the show and says whether it changed it (a version bump). */
async function editShow(
	context: MutationCtx,
	edit: (config: TvConfig) => TvConfig
): Promise<{ version: number; isChanged: boolean }> {
	const { version: before } = await readTvConfig(context.db);
	const version = await editConfig(context, edit);
	return { version, isChanged: version !== before };
}

/** The singleton config row's id, for the log's `entity`; a board edit has just written it. */
async function configEntity(context: MutationCtx) {
	const row = await context.db.query("tvConfig").first();
	invariant(row, "tvConfig row exists after a board edit");
	return entityKey("tvConfig", row._id);
}

/** The slide fields the log tracks, borrowing the `tvSlides` allow-list. `file` is a path: named, never shown. */
// dry-ignore -- picks a slide's logged fields; chat-ingest's citedMessage maps a message alike, in another app
function trackedOf(slide: TvConfigSlide) {
	return {
		title: slide.title,
		durationSec: slide.duration,
		enabled: slide.enabled,
		file: slide.src,
	};
}

async function eventName(
	context: QueryCtx,
	slide: TvConfigSlide
): Promise<string | undefined> {
	if (slide.event === undefined) return undefined;
	const id = context.db.normalizeId("events", slide.event);
	if (id === null) return undefined;
	const event = await context.db.get(id);
	return event?.name;
}

async function slideOrRefuse(
	context: QueryCtx,
	id: string
): Promise<{ slide: TvConfigSlide; config: TvConfig }> {
	const { config } = await readConfig(context.db);
	const slide = config.slides.find((candidate) => candidate.id === id);
	if (!slide) refuse({ type: "TvSlideNotFound" });
	return { slide, config };
}

function row(slide: TvConfigSlide) {
	return {
		_id: slide.id,
		title: slide.title ?? slide.id,
		kind: slide.type,
		durationSec: slide.duration,
		enabled: slide.enabled,
		fromEvent: isEventSlide(slide),
	};
}

async function assetPaths(context: QueryCtx): Promise<Set<string>> {
	const assets = await packAssets(context.db);
	return new Set(assets.map((asset) => asset.path));
}

/** Board-only: the slides in show order, as the list shows them. */
export const listConfigSlides = can("manage")
	.the("Space")
	.asQuery({
		args: {},
		handler: async (context) => {
			const { config } = await readConfig(context.db);
			const paths = await assetPaths(context);
			const vanished = new Set(await vanishedAssetPaths(context.db));
			return asyncMap(config.slides, async (slide) => ({
				...row(slide),
				eventName: await eventName(context, slide),
				isMissing: !paths.has(slide.src) || vanished.has(slide.src),
			}));
		},
	});

/** Board-only: one slide and a URL to its file (the sheet loads HTML from it); null for an id that is gone (a sheet may be open on a slide just deleted). */
export const getConfigSlide = can("manage")
	.the("Space")
	.asQuery({
		args: { id: v.string() },
		handler: async (context, args) => {
			const { config } = await readConfig(context.db);
			const slide = config.slides.find((other) => other.id === args.id);
			if (!slide) return null;
			const asset = await assetAt(context, slide.src);
			const url =
				asset === null
					? null
					: await context.storage.getUrl(asset.fileId);
			return { ...row(slide), isMissing: url === null, url };
		},
	});

/** Board-only: config.xml as saved (an empty show before the first save), the built pack, and whether the legacy slides still await the migration. */
export const getPackState = can("manage")
	.the("Space")
	.asQuery({
		args: {},
		handler: async (context) => {
			const row = await context.db.query("tvConfig").first();
			const { config, isSaved } = await readConfig(context.db);
			const { version, packVersion } = await readTvConfig(context.db);
			return {
				xml: row?.xml ?? serializeConfig(config),
				// Legacy slides not yet moved: `config` is empty and writes are refused.
				isAwaitingMigration: await isAwaitingMigration(
					context.db,
					isSaved
				),
				version,
				packVersion,
				// Pack files whose blob is gone: a build cannot zip them until they are replaced.
				missingAssets: await vanishedAssetPaths(context.db),
				packUrl:
					row?.packFileId === undefined
						? null
						: await context.storage.getUrl(row.packFileId),
			};
		},
	});

/** Board-only: what the TV shows now: enabled slides with file URLs, and the assets HTML slides may use. */
export const previewPack = can("manage")
	.the("Space")
	.asQuery({
		args: {},
		handler: async (context) => {
			const { config } = await readConfig(context.db);
			const assets = await packAssets(context.db);
			const urls = new Map(
				await asyncMap(
					assets,
					async (asset) =>
						[
							asset.path,
							await context.storage.getUrl(asset.fileId),
						] as const
				)
			);
			const slides = config.slides.flatMap((slide) => {
				const url = urls.get(slide.src);
				return slide.enabled && url
					? [
							{
								id: slide.id,
								kind: slide.type,
								durationSec: slide.duration,
								url,
							},
						]
					: [];
			});
			return {
				transition: config.transition,
				slides,
				assets: assets.flatMap((asset) => {
					const url = urls.get(asset.path);
					return isAssetPath(asset.path) && url
						? [{ path: asset.path, url }]
						: [];
				}),
			};
		},
	});

/**
 * Board-only: the live config.xml editor. Content problems come back as
 * lines to show, not as a refusal; a save over a newer version is refused.
 */
export const saveConfigXml = can("manage")
	.the("Space")
	.asMutation({
		args: { xml: v.string(), expectedVersion: v.number() },
		handler: async (
			context,
			args
		): Promise<
			{ ok: true; version: number } | { ok: false; problems: string[] }
		> => {
			const { version } = await readTvConfig(context.db);
			if (version !== args.expectedVersion)
				refuse({ type: "TvConfigStale" });
			const { config: saved, isSaved } = await readConfig(context.db);
			if (await isAwaitingMigration(context.db, isSaved))
				refuse({ type: "TvConfigNotMigrated" });
			const parsed = parseConfigXml(args.xml);
			if (parsed.isErr())
				return {
					ok: false,
					problems: parsed.error.map((problem) =>
						describeProblem(problem)
					),
				};
			const paths = await assetPaths(context);
			const problems = [
				...missingSources(parsed.value, paths),
				...eventSlideProblems(saved, parsed.value),
			];
			if (problems.length > 0)
				return {
					ok: false,
					problems: problems.map((problem) =>
						describeProblem(problem)
					),
				};
			const { version: next } = await editShow(
				context,
				() => parsed.value
			);
			if (serializeConfig(saved) !== serializeConfig(parsed.value))
				await logActivity(context, {
					kind: "tv.config_saved",
					actorId: context.viewer._id,
					entity: await configEntity(context),
					label: "Slide list",
					details: { type: "none" },
				});
			return { ok: true, version: next };
		},
	});

/** Board-only: a new slide at the end, from an uploaded image or HTML file. */
export const addConfigSlide = can("manage")
	.the("Space")
	.asMutation({
		args: {
			title: v.string(),
			kind: slideKind,
			fileId: v.id("_storage"),
			durationSec: v.optional(v.number()),
		},
		handler: async (context, args): Promise<string> => {
			const title = cleanTitle(args.title);
			const duration = args.durationSec ?? TV_LIMITS.durationDefault;
			checkDuration(duration);
			const { config } = await readConfig(context.db);
			const id = nextSlideId(config);
			const { path: source, file } = await checkReplacement(
				context,
				config,
				{
					id,
					type: args.kind,
					fileId: args.fileId,
				}
			);
			const { isChanged } = await editShow(context, (current) =>
				unwrap(
					appendSlide(current, {
						id,
						type: args.kind,
						src: source,
						duration,
						enabled: true,
						title,
					})
				)
			);
			await putFile(context, source, file);
			if (isChanged)
				await logActivity(context, {
					kind: "tv.config_slide_added",
					actorId: context.viewer._id,
					entity: await configEntity(context),
					label: title,
					details: { type: "none" },
				});
			return id;
		},
	});

/** Board-only: edit a manual slide; a new file replaces the old one (whose blob is deleted). An event's slide takes only a new `durationSec`. */
export const updateConfigSlide = can("manage")
	.the("Space")
	.asMutation({
		args: {
			id: v.string(),
			title: v.optional(v.string()),
			durationSec: v.optional(v.number()),
			enabled: v.optional(v.boolean()),
			fileId: v.optional(v.id("_storage")),
		},
		handler: async (context, args): Promise<null> => {
			const { slide, config } = await slideOrRefuse(context, args.id);
			if (args.durationSec !== undefined) checkDuration(args.durationSec);
			const title =
				args.title === undefined ? undefined : cleanTitle(args.title);
			const replacement =
				args.fileId === undefined
					? undefined
					: await checkReplacement(context, config, {
							id: slide.id,
							type: slide.type,
							fileId: args.fileId,
							owner: slide.id,
						});
			await editConfig(context, (current) =>
				unwrap(
					setSlideFields(current, args.id, {
						title,
						duration: args.durationSec,
						enabled: args.enabled,
						src: replacement?.path,
					})
				)
			);
			if (replacement)
				await putFile(context, replacement.path, replacement.file);
			const { config: after } = await readConfig(context.db);
			const next = after.slides.find((other) => other.id === args.id);
			invariant(next, "an edited config slide is still in the show");
			// A same-extension replacement keeps `src`, so it is named here, not by the diff.
			const fields = new Set(
				fieldNames(
					fieldChanges("tvSlides", trackedOf(slide), trackedOf(next))
				)
			);
			if (replacement !== undefined) fields.add("file");
			if (fields.size > 0)
				await logActivity(context, {
					kind: "tv.config_slide_updated",
					actorId: context.viewer._id,
					entity: await configEntity(context),
					label: next.title ?? next.id,
					details: { type: "fields", fields: [...fields] },
				});
			return null;
		},
	});

/** Board-only: swap a slide, an event's included, with its neighbour; a no-op at the ends. */
export const moveConfigSlide = can("manage")
	.the("Space")
	.asMutation({
		args: {
			id: v.string(),
			direction: v.union(v.literal("up"), v.literal("down")),
		},
		handler: async (context, args): Promise<null> => {
			const { config: before } = await readConfig(context.db);
			await editConfig(context, (current) =>
				unwrap(moveSlide(current, args.id, args.direction))
			);
			const { config: after } = await readConfig(context.db);
			const from = before.slides.findIndex(
				(slide) => slide.id === args.id
			);
			const to = after.slides.findIndex((slide) => slide.id === args.id);
			const moved = after.slides[to];
			if (from !== to)
				await logActivity(context, {
					kind: "tv.config_slide_moved",
					actorId: context.viewer._id,
					entity: await configEntity(context),
					label: moved.title ?? moved.id,
					details: { type: "move", from, to },
				});
			return null;
		},
	});

/** Board-only: put every slide in the order of `ids` (the current ids, each once); event slides included. */
export const reorderConfigSlides = can("manage")
	.the("Space")
	.asMutation({
		args: { ids: v.array(v.string()) },
		handler: async (context, args): Promise<null> => {
			const { isChanged } = await editShow(context, (current) =>
				unwrap(reorderSlides(current, args.ids))
			);
			if (isChanged)
				await logActivity(context, {
					kind: "tv.config_slides_reordered",
					actorId: context.viewer._id,
					entity: await configEntity(context),
					label: "Slide list",
					details: { type: "none" },
				});
			return null;
		},
	});

/** Board-only: remove a manual slide; its file goes with the next save's prune. */
export const removeConfigSlide = can("manage")
	.the("Space")
	.asMutation({
		args: { id: v.string() },
		handler: async (context, args): Promise<null> => {
			const { slide } = await slideOrRefuse(context, args.id);
			const { isChanged } = await editShow(context, (current) =>
				unwrap(removeSlide(current, args.id))
			);
			if (isChanged)
				await logActivity(context, {
					kind: "tv.config_slide_removed",
					actorId: context.viewer._id,
					entity: await configEntity(context),
					label: slide.title ?? slide.id,
					details: { type: "none" },
				});
			return null;
		},
	});
