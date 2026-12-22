import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";

import { isAwaitingMigration, readConfig } from "./configStore.ts";
import { tvCutoff } from "./eventCutoff.ts";
import { eventSlideHtml } from "./eventSlide.ts";
import {
	EVENT_FONT_KEYS,
	eventSlideEntry,
	eventSlidePaths,
	fontSize,
} from "./eventSlideFiles.ts";
import { NO_PICTURE_DETAIL, setTvStatus } from "./eventTvStatus.ts";
import {
	type Built,
	type CommitOutcome,
	commitOwned,
	type FileSpec,
	type PlanOutcome,
	planOwned,
	removeNamedFromConfig,
	removeOwned,
	type StoredFile,
} from "./ownedSlide.ts";
import { imageExtension, packContentType } from "./packPaths.ts";

// What an event puts in the pack, decided from the live event: whether it is
// on, its page and its picture. The pack rules that every owner shares
// (what fits, commit, remove) are in ownedSlide.ts.

export type EventSlideSource =
	| { kind: "waiting" }
	| { kind: "off" }
	| PlanOutcome;

type Picture = {
	pictureId: Id<"_storage">;
	extension: string;
	size: number;
	contentType: string;
};

function isEventOnTv(
	event: Pick<Doc<"events">, "showOnTv" | "endsAt" | "tvUntil">,
	now: number
): boolean {
	return event.showOnTv === true && now < tvCutoff(event);
}

async function pictureOf(
	database: QueryCtx["db"],
	event: Doc<"events">
): Promise<Picture | undefined> {
	if (event.pictureId === undefined) return undefined;
	const meta = await database.system.get("_storage", event.pictureId);
	const contentType = meta?.contentType;
	const extension = imageExtension(contentType);
	if (meta === null || contentType === undefined || extension === undefined)
		return undefined;
	return {
		pictureId: event.pictureId,
		extension,
		size: meta.size,
		contentType,
	};
}

/** The page in its state at `now` (soon, live or past), and the files it uses. */
function build(
	event: Doc<"events">,
	picture: Picture | undefined,
	now: number
): Built {
	const paths = eventSlidePaths(event._id, picture);
	const html = eventSlideHtml(
		{
			name: event.name,
			description: event.description,
			startsAt: event.startsAt,
			endsAt: event.endsAt,
			startsAtLocal: event.startsAtLocal,
			endsAtLocal: event.endsAtLocal,
			paths,
			signUpUrl: event.link,
		},
		now
	);
	const fonts: FileSpec[] = EVENT_FONT_KEYS.map((key) => ({
		path: paths.fonts[key],
		contentType: packContentType(paths.fonts[key]),
		size: fontSize(key),
		origin: { font: key },
	}));
	if (picture === undefined || paths.picture === undefined)
		return { html, files: fonts, isPictureDropped: false };
	return {
		html,
		isPictureDropped: false,
		files: [
			...fonts,
			{
				path: paths.picture,
				contentType: picture.contentType,
				size: picture.size,
				origin: { copyOf: picture.pictureId },
			},
		],
	};
}

/**
 * The event's page with its picture, then (when a picture exists) the page
 * with the wordmark panel instead: the builds to try, best first.
 */
function builds(
	event: Doc<"events">,
	picture: Picture | undefined,
	now: number
): Built[] {
	const full = build(event, picture, now);
	if (picture === undefined) return [full];
	return [full, { ...build(event, undefined, now), isPictureDropped: true }];
}

/** What the event should put in the pack now. */
export async function eventSlideSource(
	context: QueryCtx,
	eventId: Id<"events">,
	now: number
): Promise<EventSlideSource> {
	const { isSaved } = await readConfig(context.db);
	if (await isAwaitingMigration(context.db, isSaved))
		return { kind: "waiting" };
	const event = await context.db.get(eventId);
	if (event === null || !isEventOnTv(event, now)) return { kind: "off" };
	return planOwned(context, {
		owner: { kind: "event", id: eventId },
		slide: eventSlideEntry(eventId, event.name),
		builds: builds(event, await pictureOf(context.db, event), now),
	});
}

/** Takes the event's slide and files off the TV. `eventId` may be any string a config named. */
export async function removeEventFromTv(
	context: MutationCtx,
	eventId: string
): Promise<void> {
	const id = context.db.normalizeId("events", eventId);
	if (id !== null) {
		await removeOwned(context, { kind: "event", id });
		return;
	}
	await removeNamedFromConfig(context, { kind: "event", id: eventId });
}

/**
 * Takes a render's stored files into the pack, when the page is still the
 * one the live event renders to and every file is in place. Never deletes
 * the files it was handed when it refuses: the render does.
 */
export async function commitEventSlideFiles(
	context: MutationCtx,
	eventId: Id<"events">,
	html: string,
	stored: StoredFile[]
): Promise<CommitOutcome> {
	const source = await eventSlideSource(context, eventId, Date.now());
	if (source.kind === "full") {
		// An existing slide that cannot be refreshed must not show stale text.
		await removeOwned(context, { kind: "event", id: eventId });
		await setTvStatus(context, eventId, "full", source.reason);
		return "full";
	}
	if (source.kind !== "on") return "stale";
	const outcome = await commitOwned(context, source, html, stored);
	if (outcome === "full") {
		await setTvStatus(
			context,
			eventId,
			"full",
			"the TV already shows the most slides it can"
		);
		return "full";
	}
	if (outcome !== "committed") return outcome;
	await setTvStatus(
		context,
		eventId,
		"shown",
		source.isPictureDropped ? NO_PICTURE_DETAIL : undefined
	);
	if (source.isPictureDropped)
		// oxlint-disable-next-line eslint/no-console -- the operator reads a slide shown without its picture in the Convex logs
		console.warn(
			`tvEvents: event ${eventId} is on the TV without its picture: the pack is nearly full`
		);
	return "committed";
}
