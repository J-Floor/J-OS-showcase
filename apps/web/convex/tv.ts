/* oxlint-disable eslint/max-lines -- the board's whole TV admin surface (pairing, slides, config, devices) in one cohesive module */
import { asyncMap } from "convex-helpers";
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { entityKey } from "./lib/activity/entry.ts";
import { fieldChanges, fieldNames } from "./lib/activity/fieldEdits.ts";
import { logActivity } from "./lib/activity/log.ts";
import { can } from "./lib/functions.ts";
import { hashPairingSecret } from "./lib/pairing/secrets.ts";
import { getOrRefuse, refuse, unwrap } from "./lib/result.ts";
import { isBlobHeld } from "./lib/tv/blobHeld.ts";
import { boardUploadUrl, discardUnheldUpload } from "./lib/tv/boardUpload.ts";
import { checkImage } from "./lib/tv/checkImage.ts";
import { editConfig, ensureConfig } from "./lib/tv/configStore.ts";
import { TV_LIMITS } from "./lib/tv/constants.ts";
import { htmlBytes } from "./lib/tv/htmlBytes.ts";
import {
	liveDevices,
	livePairings,
	readTvConfig,
	slidesInOrder,
} from "./lib/tv/queries.ts";
import { scheduleDayValidator, validateSchedule } from "./lib/tv/schedule.ts";
import { checkDuration, cleanTitle } from "./lib/tv/slideChecks.ts";
import { NAME_MAX, checkLength } from "./lib/validate.ts";

async function pairingForCode(
	context: QueryCtx,
	code: string
): Promise<Doc<"tvPairings"> | null> {
	const codeHash = await hashPairingSecret(code);
	return context.db
		.query("tvPairings")
		.withIndex("by_codeHash", (range) => range.eq("codeHash", codeHash))
		.first();
}

/** Board-only: the state of the pairing a QR code points at. */
export const pairingStatus = can("manage")
	.the("Space")
	.asQuery({
		args: { code: v.string() },
		handler: async (
			context,
			args
		): Promise<"pending" | "expired" | "used" | "unknown"> => {
			const row = await pairingForCode(context, args.code);
			if (!row) return "unknown";
			if (row.approved === true) return "used";
			return row.expiresAt <= Date.now() ? "expired" : "pending";
		},
	});

/** Board-only: approve the pairing a TV started, naming the TV. */
export const approvePairing = can("manage")
	.the("Space")
	.asMutation({
		args: { code: v.string(), label: v.string() },
		handler: async (context, args): Promise<void> => {
			unwrap(checkLength(args.label, NAME_MAX));
			const label = args.label.trim();
			if (label === "") refuse({ type: "TvPairingInvalid" });
			const row = await pairingForCode(context, args.code);
			if (!row) refuse({ type: "TvPairingInvalid" });
			if (row.approved === true) refuse({ type: "TvPairingUsed" });
			if (row.expiresAt <= Date.now())
				refuse({ type: "TvPairingExpired" });
			const active = await liveDevices(context.db);
			// An approved pairing is not a device until its TV claims it, so it
			// holds a slot too; otherwise sequential approvals overshoot the cap.
			const now = Date.now();
			const pairings = await livePairings(context.db, now);
			const reserved = pairings.filter(
				(pairing) =>
					pairing.approved === true && pairing.deviceId === undefined
			).length;
			if (active.length + reserved >= TV_LIMITS.maxDevices)
				refuse({ type: "TvTooManyDevices" });
			// The device is logged when its TV claims it (`tvInternal.claimPairing`).
			await context.db.patch(row._id, {
				label,
				approved: true,
				approvedBy: context.viewer._id,
			});
		},
	});

/** Live TVs always list; this many recent revoked ones are shown beside them. */
const REVOKED_LISTED = 20;

const slideKind = v.union(v.literal("image"), v.literal("html"));
const transitionValue = v.union(
	v.literal("fade"),
	v.literal("slide"),
	v.literal("none")
);

/**
 * Once a config.xml is saved the pack is the source of truth, and a legacy
 * tvSlides edit would change nothing the TV shows (and bump the version
 * without a pack build). Refuse it; the board edits through `tvContent`.
 */
async function refuseOnceConfigSaved(context: QueryCtx): Promise<void> {
	const config = await context.db.query("tvConfig").first();
	if (config?.xml !== undefined) refuse({ type: "TvLegacyEditsClosed" });
}

/** Every slide/config change calls this so the TV's poll sees it. */
async function bumpVersion(context: MutationCtx): Promise<void> {
	const config = await ensureConfig(context);
	await context.db.patch(config._id, { version: config.version + 1 });
}

/**
 * Refuse a blob another slide, a pack file or an event already holds
 * (deleting one would break both).
 */
async function refuseHeldFile(
	context: QueryCtx,
	fileId: Id<"_storage">
): Promise<void> {
	if (await isBlobHeld(context, fileId)) refuse({ type: "TvImageInvalid" });
}

/** `others` are the slides this body sits beside (not the one being edited). */
function checkHtml(htmlText: string, others: Doc<"tvSlides">[]): void {
	if (htmlText.trim() === "") refuse({ type: "TvSlideInvalid" });
	const bytes = htmlBytes(htmlText);
	const total = others.reduce(
		(sum, slide) => sum + htmlBytes(slide.htmlText ?? ""),
		bytes
	);
	if (bytes > TV_LIMITS.htmlMax || total > TV_LIMITS.htmlTotalMax)
		refuse({ type: "TvHtmlTooLarge" });
}

async function slideOrRefuse(
	context: QueryCtx,
	id: Id<"tvSlides">
): Promise<Doc<"tvSlides">> {
	const slide = await getOrRefuse(context.db, id, {
		type: "TvSlideNotFound",
	});
	return slide;
}

function summary(slide: Doc<"tvSlides">) {
	return {
		_id: slide._id,
		title: slide.title,
		kind: slide.kind,
		durationSec: slide.durationSec,
		position: slide.position,
		enabled: slide.enabled,
		hasFile: slide.fileId !== undefined,
		...(slide.htmlText === undefined
			? {}
			: { htmlLength: htmlBytes(slide.htmlText) }),
	};
}

// --- legacy tvSlides API (listSlides, getSlide, createSlide, updateSlide,
// deleteSlide, moveSlide, previewSlides): no UI caller since the config pack;
// removed with tvSlides in the cleanup PR. Behaviour is unchanged. ---

/**
 * Board-only: every slide in show order, without the HTML bodies.
 *
 * @deprecated legacy tvSlides API: no UI caller since the config pack; removed with tvSlides in the cleanup PR
 */
export const listSlides = can("manage")
	.the("Space")
	.asQuery({
		args: {},
		handler: async (context) => {
			const slides = await slidesInOrder(context.db);
			return slides.map((slide) => summary(slide));
		},
	});

/**
 * Board-only: one slide, with its HTML body.
 *
 * @deprecated legacy tvSlides API: no UI caller since the config pack; removed with tvSlides in the cleanup PR
 */
export const getSlide = can("manage")
	.the("Space")
	.asQuery({
		args: { id: v.id("tvSlides") },
		handler: async (context, args) => {
			const slide = await slideOrRefuse(context, args.id);
			return { ...summary(slide), htmlText: slide.htmlText };
		},
	});

/** Board-only: a one-shot URL to upload a slide image to. */
export const generateUploadUrl = can("manage")
	.the("Space")
	.asMutation({
		args: {},
		handler: (context): Promise<string> => boardUploadUrl(context),
	});

/**
 * Board-only: delete an uploaded blob a slide was refused for. A no-op when
 * a slide or an event holds it.
 */
export const discardUpload = can("manage")
	.the("Space")
	.asMutation({
		args: { fileId: v.id("_storage") },
		handler: (context, { fileId }): Promise<void> =>
			discardUnheldUpload(context, fileId),
	});

/**
 * Board-only: add a slide at the end of the show.
 *
 * @deprecated legacy tvSlides API: no UI caller since the config pack; removed with tvSlides in the cleanup PR
 */
export const createSlide = can("manage")
	.the("Space")
	.asMutation({
		args: {
			title: v.string(),
			kind: slideKind,
			htmlText: v.optional(v.string()),
			fileId: v.optional(v.id("_storage")),
			durationSec: v.optional(v.number()),
		},
		handler: async (context, args): Promise<Id<"tvSlides">> => {
			await refuseOnceConfigSaved(context);
			const title = cleanTitle(args.title);
			const durationSec = args.durationSec ?? TV_LIMITS.durationDefault;
			checkDuration(durationSec);
			const existing = await slidesInOrder(context.db);
			if (args.kind === "html") {
				if (args.htmlText === undefined || args.fileId !== undefined)
					refuse({ type: "TvSlideInvalid" });
				checkHtml(args.htmlText, existing);
			} else {
				if (args.fileId === undefined || args.htmlText !== undefined)
					refuse({ type: "TvSlideInvalid" });
				await checkImage(context, args.fileId);
			}
			if (existing.length >= TV_LIMITS.maxSlides)
				refuse({ type: "TvTooManySlides" });
			if (args.fileId !== undefined)
				await refuseHeldFile(context, args.fileId);
			const last = existing.at(-1);
			const id = await context.db.insert("tvSlides", {
				title,
				kind: args.kind,
				...contentFieldsOf(args),
				durationSec,
				position: last ? last.position + 1 : 0,
				enabled: true,
				updatedAt: Date.now(),
			});
			await bumpVersion(context);
			await logActivity(context, {
				kind: "tv.slide_created",
				actorId: context.viewer._id,
				entity: entityKey("tvSlides", id),
				label: title,
				details: { type: "none" },
			});
			return id;
		},
	});

/**
 * Validates a slide edit's HTML or image and returns the content part of the
 * patch. Only a
 * real change to either bumps `updatedAt`, the manifest `rev` the TV
 * re-downloads on: a title, duration or enabled edit must not.
 */
/** The stored content of a new slide: whichever of its two sources was given. */
function contentFieldsOf(args: {
	htmlText?: string | undefined;
	fileId?: Id<"_storage"> | undefined;
}): { htmlText?: string; fileId?: Id<"_storage"> } {
	return {
		...(args.htmlText !== undefined && { htmlText: args.htmlText }),
		...(args.fileId !== undefined && { fileId: args.fileId }),
	};
}

async function applyContent(
	context: MutationCtx,
	current: { slide: Doc<"tvSlides">; slides: Doc<"tvSlides">[] },
	args: { htmlText?: string; fileId?: Id<"_storage"> }
): Promise<Partial<Doc<"tvSlides">>> {
	const { slide, slides } = current;
	const isWrongKind =
		(args.htmlText !== undefined && slide.kind !== "html") ||
		(args.fileId !== undefined && slide.kind !== "image");
	if (isWrongKind) refuse({ type: "TvSlideInvalid" });
	if (args.htmlText !== undefined) {
		checkHtml(
			args.htmlText,
			slides.filter((other) => other._id !== slide._id)
		);
		return args.htmlText === slide.htmlText
			? {}
			: { htmlText: args.htmlText, updatedAt: Date.now() };
	}
	if (args.fileId === undefined || args.fileId === slide.fileId) return {};
	await checkImage(context, args.fileId);
	await refuseHeldFile(context, args.fileId);
	if (slide.fileId) await context.storage.delete(slide.fileId);
	return { fileId: args.fileId, updatedAt: Date.now() };
}

/**
 * Board-only: edit a slide. A replaced image's old blob is deleted.
 *
 * @deprecated legacy tvSlides API: no UI caller since the config pack; removed with tvSlides in the cleanup PR
 */
export const updateSlide = can("manage")
	.the("Space")
	.asMutation({
		args: {
			id: v.id("tvSlides"),
			title: v.optional(v.string()),
			htmlText: v.optional(v.string()),
			fileId: v.optional(v.id("_storage")),
			durationSec: v.optional(v.number()),
			enabled: v.optional(v.boolean()),
		},
		handler: async (context, args): Promise<void> => {
			await refuseOnceConfigSaved(context);
			const slide = await slideOrRefuse(context, args.id);
			const slides = await slidesInOrder(context.db);
			const patch = await applyContent(context, { slide, slides }, args);
			if (args.title !== undefined) patch.title = cleanTitle(args.title);
			if (args.durationSec !== undefined) {
				checkDuration(args.durationSec);
				patch.durationSec = args.durationSec;
			}
			if (args.enabled !== undefined) patch.enabled = args.enabled;
			await context.db.patch(slide._id, patch);
			await bumpVersion(context);
			// `updatedAt` is the TV's download marker, not a board edit.
			const edited: Partial<Doc<"tvSlides">> = { ...patch };
			delete edited.updatedAt;
			const changes = fieldChanges("tvSlides", slide, edited);
			if (changes.length > 0)
				await logActivity(context, {
					kind: "tv.slide_updated",
					actorId: context.viewer._id,
					entity: entityKey("tvSlides", slide._id),
					label: patch.title ?? slide.title,
					details: { type: "fields", fields: fieldNames(changes) },
				});
		},
	});

/**
 * Board-only: remove a slide and its image blob.
 *
 * @deprecated legacy tvSlides API: no UI caller since the config pack; removed with tvSlides in the cleanup PR
 */
export const deleteSlide = can("manage")
	.the("Space")
	.asMutation({
		args: { id: v.id("tvSlides") },
		handler: async (context, args): Promise<void> => {
			await refuseOnceConfigSaved(context);
			const slide = await slideOrRefuse(context, args.id);
			if (slide.fileId) await context.storage.delete(slide.fileId);
			await context.db.delete(slide._id);
			await bumpVersion(context);
			await logActivity(context, {
				kind: "tv.slide_deleted",
				actorId: context.viewer._id,
				entity: entityKey("tvSlides", slide._id),
				label: slide.title,
				details: { type: "none" },
			});
		},
	});

/**
 * Board-only: swap a slide with its neighbour; a no-op at the ends.
 *
 * @deprecated legacy tvSlides API: no UI caller since the config pack; removed with tvSlides in the cleanup PR
 */
export const moveSlide = can("manage")
	.the("Space")
	.asMutation({
		args: {
			id: v.id("tvSlides"),
			direction: v.union(v.literal("up"), v.literal("down")),
		},
		handler: async (context, args): Promise<void> => {
			await refuseOnceConfigSaved(context);
			const slide = await slideOrRefuse(context, args.id);
			const neighbour =
				args.direction === "up"
					? await context.db
							.query("tvSlides")
							.withIndex("by_position", (range) =>
								range.lt("position", slide.position)
							)
							.order("desc")
							.first()
					: await context.db
							.query("tvSlides")
							.withIndex("by_position", (range) =>
								range.gt("position", slide.position)
							)
							.first();
			if (!neighbour) return;
			await context.db.patch(slide._id, { position: neighbour.position });
			await context.db.patch(neighbour._id, { position: slide.position });
			await bumpVersion(context);
			await logActivity(context, {
				kind: "tv.slide_moved",
				actorId: context.viewer._id,
				entity: entityKey("tvSlides", slide._id),
				label: slide.title,
				details: {
					type: "move",
					from: slide.position,
					to: neighbour.position,
				},
			});
		},
	});

/** Board-only: the slideshow settings. */
export const getConfig = can("manage")
	.the("Space")
	.asQuery({
		args: {},
		handler: async (context) => {
			const { transition, version } = await readTvConfig(context.db);
			return { transition, version };
		},
	});

/** Board-only: choose how slides change. */
export const setTransition = can("manage")
	.the("Space")
	.asMutation({
		args: { transition: transitionValue },
		handler: async (context, args): Promise<void> => {
			const config = await ensureConfig(context);
			await (config.xml === undefined
				? context.db.patch(config._id, {
						transition: args.transition,
						version: config.version + 1,
					})
				: editConfig(context, (current) => ({
						...current,
						transition: args.transition,
					})));
			const changes = fieldChanges("tvConfig", config, {
				transition: args.transition,
			});
			const [change] = changes;
			if (changes.length > 0)
				await logActivity(context, {
					kind: "tv.transition_set",
					actorId: context.viewer._id,
					entity: entityKey("tvConfig", config._id),
					label: "Transition",
					details: change,
				});
		},
	});

/**
 * Board-only: the paired TVs: every live one plus the latest revoked ones.
 * Device rows hold no person reference, so erasing a board member cannot change this list.
 */
export const listDevices = can("manage")
	.the("Space")
	.asQuery({
		args: {},
		handler: async (context) => {
			const live = await liveDevices(context.db);
			const revoked = await context.db
				.query("tvDevices")
				.filter((range) =>
					range.neq(range.field("revokedAt"), undefined)
				)
				.order("desc")
				.take(REVOKED_LISTED);
			const devices = [...live, ...revoked].toSorted(
				(left, right) => right._creationTime - left._creationTime
			);
			return devices.map((device) => ({
				_id: device._id,
				label: device.label,
				createdAt: device.createdAt,
				lastSeenAt: device.lastSeenAt,
				revokedAt: device.revokedAt,
				schedule: device.schedule,
			}));
		},
	});

/** The board's TV `id`, whether live or revoked; refuses a missing one. */
async function boardDevice(
	context: MutationCtx,
	id: Id<"tvDevices">
): Promise<Doc<"tvDevices">> {
	return getOrRefuse(context.db, id, { type: "TvDeviceNotFound" });
}

type ScheduleDay = NonNullable<Doc<"tvDevices">["schedule"]>[number];

/** Field-by-field equality of two weekly schedules; absent equals absent. */
function isSameSchedule(
	before: readonly ScheduleDay[] | undefined,
	after: readonly ScheduleDay[] | undefined
): boolean {
	if (before === undefined || after === undefined) return before === after;
	return (
		before.length === after.length &&
		before.every((day, index) => {
			const other = after[index];
			return (
				day.day === other.day &&
				day.closed === other.closed &&
				day.on === other.on &&
				day.off === other.off
			);
		})
	);
}

/** A TV's name for the log; a TV with no name reads as "TV". */
function deviceLabel(device: Doc<"tvDevices">): string {
	return device.label.trim() === "" ? "TV" : device.label;
}

/** Board-only: cut a TV off. Its token stops working; the row stays listed. */
export const revokeDevice = can("manage")
	.the("Space")
	.asMutation({
		args: { id: v.id("tvDevices") },
		handler: async (context, args): Promise<void> => {
			const device = await boardDevice(context, args.id);
			if (device.revokedAt !== undefined) return;
			await context.db.patch(device._id, { revokedAt: Date.now() });
			await logActivity(context, {
				kind: "tv.device_revoked",
				actorId: context.viewer._id,
				entity: entityKey("tvDevices", device._id),
				label: deviceLabel(device),
				details: { type: "none" },
			});
		},
	});

/** Board-only: remove a revoked TV's entry for good. A live TV must be revoked first. */
// fallow-ignore-next-line code-duplication -- same builder and device read as revokeDevice; the two handlers act differently
export const deleteDevice = can("manage")
	.the("Space")
	.asMutation({
		args: { id: v.id("tvDevices") },
		handler: async (context, args): Promise<void> => {
			const device = await boardDevice(context, args.id);
			if (device.revokedAt === undefined)
				refuse({ type: "TvDeviceNotRevoked" });
			await context.db.delete(device._id);
			await logActivity(context, {
				kind: "tv.device_deleted",
				actorId: context.viewer._id,
				entity: entityKey("tvDevices", device._id),
				label: deviceLabel(device),
				details: { type: "none" },
			});
		},
	});

/** Board-only: set a TV's weekly power schedule; an empty list clears it (always on). */
export const setDeviceSchedule = can("manage")
	.the("Space")
	.asMutation({
		args: { id: v.id("tvDevices"), days: v.array(scheduleDayValidator) },
		handler: async (context, args): Promise<void> => {
			const device = await context.db.get(args.id);
			if (!device || device.revokedAt !== undefined)
				refuse({ type: "TvDeviceNotFound" });
			const checked = validateSchedule(args.days);
			if (checked.isErr()) refuse({ type: "TvScheduleInvalid" });
			const schedule =
				checked.value.length === 0 ? undefined : checked.value;
			await context.db.patch(device._id, {
				schedule,
				scheduleVersion: (device.scheduleVersion ?? 0) + 1,
			});
			if (isSameSchedule(device.schedule, schedule)) return;
			await logActivity(context, {
				kind: "tv.device_schedule_set",
				actorId: context.viewer._id,
				entity: entityKey("tvDevices", device._id),
				label: deviceLabel(device),
				details: { type: "none" },
			});
		},
	});

/**
 * Board-only: what the TV would show now (enabled slides, in order).
 *
 * @deprecated legacy tvSlides API: no UI caller since the config pack; removed with tvSlides in the cleanup PR
 */
export const previewSlides = can("manage")
	.the("Space")
	.asQuery({
		args: {},
		handler: async (context) => {
			const { transition } = await readTvConfig(context.db);
			const slides = await slidesInOrder(context.db);
			const shown = await asyncMap(
				slides.filter((slide) => slide.enabled),
				async (slide) => ({
					id: slide._id,
					title: slide.title,
					kind: slide.kind,
					durationSec: slide.durationSec,
					html: slide.kind === "html" ? slide.htmlText : undefined,
					imageUrl: slide.fileId
						? ((await context.storage.getUrl(slide.fileId)) ??
							undefined)
						: undefined,
				})
			);
			return {
				transition,
				slides: shown,
			};
		},
	});
