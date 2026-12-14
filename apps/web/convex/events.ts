/* oxlint-disable eslint/max-lines -- every event mutation shares the reminder and TV-sync side effects, so the create, update and delete paths stay in one place to be read together */
import { invariant } from "@j-os/result";
import { asyncMap } from "convex-helpers";
import { v } from "convex/values";
import { err, ok, type Result } from "neverthrow";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalQuery, type MutationCtx } from "./_generated/server";
import { entityKey } from "./lib/activity/entry.ts";
import { fieldChanges, updateDetails } from "./lib/activity/fieldEdits.ts";
import { logActivity } from "./lib/activity/log.ts";
import { eventLive } from "./lib/attendance.ts";
import type { DocPatch } from "./lib/docPatch.ts";
import type { EventsError } from "./lib/errors/events.ts";
import type { InputError } from "./lib/errors/input.ts";
import { checkSiteZone, insertEvent } from "./lib/events/insertEvent.ts";
import { can, internalMutation, publicEndpoint } from "./lib/functions.ts";
import { displayName } from "./lib/names.ts";
import { getOrRefuse, refuse, unwrap } from "./lib/result.ts";
import { isBoardLevel } from "./lib/roles.ts";
import { normalizeHttpUrl } from "./lib/safeUrl.ts";
import { utcFromLocal } from "./lib/time.ts";
import { isBlobHeld } from "./lib/tv/blobHeld.ts";
import {
	boardUploadUrl,
	deleteBlob,
	discardUnheldUpload,
} from "./lib/tv/boardUpload.ts";
import { checkImage } from "./lib/tv/checkImage.ts";
import { scheduleEventTvSync, touchesTv } from "./lib/tv/eventSync.ts";
import {
	checkLength,
	clearable,
	DESCRIPTION_MAX,
	EVENT_LINK_MAX,
	NAME_MAX,
	normalizeText,
	requiredText,
} from "./lib/validate.ts";
import { currentActorId } from "./lifecycle.ts";
import { scheduleEventReminders } from "./notify/eventReminders.ts";

// Mirrors purge.ts's BATCH_SIZE rationale: a board could delete an event with
// far more attendance rows than fit one transaction's read/write limits, so
// the purge is a bounded, self-rescheduling batch rather than a single
// collect+delete.
const BATCH_SIZE = 200;
const ATTENDEE_ROSTER_CAP = 500;

export const createEvent = can("create")
	.the("Events")
	.viaCli({
		command: "events.create",
		entity: "event",
		done: "created",
		action: "create",
		target: "result",
		describe:
			"Create a community event with its name, start and end times, and an optional description.",
		whenToUse:
			"Use when an event is announced by email, WhatsApp or a call and the board wants it on the calendar. J floor schedules reminders to every community member once a board member approves. For an event suggested in chat, use suggestions approve-event.",
		approval: ["notify"],
		next: ["events.list"],
	})
	.asMutation({
		args: {
			name: v.string(),
			startsAtLocal: v.string(),
			endsAtLocal: v.string(),
			description: v.optional(v.string()),
		},
		handler: async (
			context,
			{ name, startsAtLocal, endsAtLocal, description }
		): Promise<Id<"events">> => {
			const createdBy = await currentActorId(context);
			invariant(createdBy, "No acting person.");
			const eventId = await insertEvent(context, {
				name,
				startsAtLocal,
				endsAtLocal,
				...(description !== undefined && { description }),
				createdBy,
			});
			const created = await context.db.get(eventId);
			invariant(created, "event vanished during its own insert");
			await logActivity(context, {
				kind: "event.created",
				actorId: createdBy,
				entity: entityKey("events", eventId),
				label: created.name,
				details: { type: "none" },
			});
			return eventId;
		},
	});

/** What the Events page needs of an event: the scheduler job ids stay on the server (they are optional fields, so the stripped row is still an event), and non-board viewers do not get the TV status fields or the link. */
function listing(event: Doc<"events">, canSeeTv: boolean): Doc<"events"> {
	const visible = { ...event };
	delete visible.tvSyncJobId;
	delete visible.tvTransitionJobIds;
	// The TV status fields and the link are for the board that runs the TV.
	if (!canSeeTv) {
		delete visible.link;
		delete visible.tvStatus;
		delete visible.tvStatusDetail;
	}
	return visible;
}

export const listEvents = can("view")
	.the("Events")
	.viaCli({
		command: "events.list",
		entity: "event",
		done: "listed",
		action: "list",
		target: "none",
		row: { label: "name", facts: ["startsAtLocal"] },
		describe: "List community events, newest first.",
		whenToUse:
			"Use when someone asks what events are on, or before changing or checking in to an event, to find its id.",
		next: ["events.update", "events.list-attendees"],
	})
	.asQuery({
		args: {},
		handler: async (context): Promise<Doc<"events">[]> => {
			// Any entitled member with space access may see the event list (the
			// Events page grants `view` to guests+). Only board/admin can create —
			// see `createEvent` and the `<Can I="create">`-gated form on the page.
			const canSeeTv = isBoardLevel(context.viewer.tier);
			const rows = await context.db.query("events").collect();
			return (
				rows
					.map((row) => listing(row, canSeeTv))
					// oxlint-disable-next-line eslint/id-length -- conventional comparator parameter names
					.sort((a, b) => b.createdAt - a.createdAt)
			);
		},
	});

export const deleteEvent = can("manage")
	.the("Events")
	.viaCli({
		command: "events.delete",
		entity: "event",
		done: "deleted",
		action: "delete",
		target: "eventId",
		describe: "Delete an event, its attendance records and its picture.",
		whenToUse:
			"Use when an event is cancelled for good and the board wants it removed. J floor removes its attendance and picture once a board member approves the delete.",
		approval: ["delete"],
		next: ["events.list"],
	})
	.asMutation({
		args: { eventId: v.id("events") },
		handler: async (context, { eventId }): Promise<void> => {
			// Delete the event doc first: it vanishes from listEvents/getEventPublic
			// immediately, which also shuts the confirm-orphan window (a pending
			// confirm checks the event still exists — see
			// lib/attendance.insertAttendanceOnce). Attendance can outlive the event
			// by a few scheduler ticks; nothing reads attendance without the event.
			// The delete trigger (lib/cascadeTriggers) cancels the reminder and TV
			// jobs, drops the picture and schedules the attendance purge.
			const event = await getOrRefuse(context.db, eventId, {
				type: "EventNotFound",
			});
			await context.db.delete(eventId);
			await logActivity(context, {
				kind: "event.deleted",
				actorId: context.viewer._id,
				entity: entityKey("events", eventId),
				label: event.name,
				details: { type: "none" },
			});
		},
	});

/**
 * Bounded batch delete of one event's attendance rows, keyed by the
 * `by_event` index. Reschedules itself while a full batch suggests more rows
 * remain — this converges because deleting shrinks the table (unlike patching
 * a `.take()` window, which never would). Not the forbidden "cancel your own
 * scheduled job" pattern: nothing here reads or cancels `_scheduled_functions`,
 * it just keeps deleting until the query comes back short.
 */
export const purgeEventAttendance = internalMutation({
	args: { eventId: v.id("events") },
	handler: async (context, { eventId }): Promise<void> => {
		const rows = await context.db
			.query("eventAttendance")
			.withIndex("by_event", (range) => range.eq("eventId", eventId))
			.take(BATCH_SIZE);
		for (const row of rows) await context.db.delete(row._id);
		if (rows.length === BATCH_SIZE) {
			await context.scheduler.runAfter(
				0,
				internal.events.purgeEventAttendance,
				{
					eventId,
				}
			);
		}
	},
});

type EventTimeFields = { startsAtLocal?: string; endsAtLocal?: string };

function mergedEventTimes(
	existing: { startsAt: number; endsAt: number },
	fields: EventTimeFields
): { startsAt: number; endsAt: number } {
	let startsAt = existing.startsAt;
	let endsAt = existing.endsAt;
	if (fields.startsAtLocal !== undefined) {
		unwrap(checkSiteZone(fields.startsAtLocal));
		startsAt = utcFromLocal(fields.startsAtLocal);
	}
	if (fields.endsAtLocal !== undefined) {
		unwrap(checkSiteZone(fields.endsAtLocal));
		endsAt = utcFromLocal(fields.endsAtLocal);
	}
	return { startsAt, endsAt };
}

function timeFieldsPatch(
	fields: EventTimeFields,
	times: { startsAt: number; endsAt: number }
) {
	return {
		...(fields.startsAtLocal === undefined
			? {}
			: {
					startsAt: times.startsAt,
					startsAtLocal: fields.startsAtLocal,
				}),
		...(fields.endsAtLocal === undefined
			? {}
			: { endsAt: times.endsAt, endsAtLocal: fields.endsAtLocal }),
	};
}

/** Drops the zoned `*Local` mirrors of the epoch fields: the epoch is the logged field. */
function withoutLocalMirrors(patch: Record<string, unknown>) {
	const logged = { ...patch };
	delete logged.startsAtLocal;
	delete logged.endsAtLocal;
	return logged;
}

/** Raw input beyond this is refused before normalising (percent-encoding can grow a link about sixfold). */
const RAW_LINK_MAX = 4000;

/** The link as stored: http(s) only, scheme defaulted, capped after normalising; blank clears it. */
function eventLinkPatch(link: string): Result<string | undefined, InputError> {
	if (normalizeText(link) === null) return ok(undefined);
	// Cheap guard before normalising: absurd input is never worth the work.
	if (link.length > RAW_LINK_MAX) return err({ type: "LinkTooLong" });
	const normalized = normalizeHttpUrl(link);
	if (normalized === null) return err({ type: "LinkNotHttp" });
	// The cap is on the stored (percent-encoded) value, which the QR must fit.
	if (normalized.length > EVENT_LINK_MAX) return err({ type: "LinkTooLong" });
	return ok(normalized);
}

type TvFieldArgs = {
	description?: string | null | undefined;
	link?: string | null | undefined;
	pictureId?: Id<"_storage"> | null | undefined;
	showOnTv?: boolean | undefined;
	tvUntilLocal?: string | null | undefined;
};

/**
 * Validates the new picture (a real image no other event or slide holds),
 * then drops the old blob. Returns the new id.
 */
async function swapPicture(
	context: MutationCtx,
	existing: Doc<"events">,
	pictureId: Id<"_storage"> | null
): Promise<Id<"_storage"> | undefined> {
	if (pictureId !== null && pictureId !== existing.pictureId) {
		await checkImage(context, pictureId);
		if (await isBlobHeld(context, pictureId))
			refuse({ type: "TvImageInvalid" });
	}
	if (existing.pictureId && existing.pictureId !== pictureId)
		await deleteBlob(context, existing.pictureId);
	return pictureId ?? undefined;
}

/**
 * Patch for the description, picture and TV fields. Every check runs before
 * the old blob is deleted, so a refused image leaves the old one in place.
 */
async function tvFieldsPatch(
	context: MutationCtx,
	existing: Doc<"events">,
	args: TvFieldArgs
): Promise<DocPatch<Doc<"events">>> {
	const patch: DocPatch<Doc<"events">> = {};
	if (args.description !== undefined)
		patch.description = normalizeText(args.description) ?? undefined;
	if (args.link === null) patch.link = undefined;
	else if (args.link !== undefined)
		patch.link = unwrap(eventLinkPatch(args.link));
	if (args.showOnTv !== undefined) patch.showOnTv = args.showOnTv;
	if (args.tvUntilLocal === null) patch.tvUntil = undefined;
	else if (args.tvUntilLocal !== undefined) {
		unwrap(checkSiteZone(args.tvUntilLocal));
		patch.tvUntil = utcFromLocal(args.tvUntilLocal);
	}
	if (args.pictureId !== undefined)
		patch.pictureId = await swapPicture(context, existing, args.pictureId);
	return patch;
}

/** The website flag is not a TV field, so it patches beside the name. */
function websiteFlagPatch(
	showOnWebsite: boolean | undefined
): Partial<Doc<"events">> {
	return showOnWebsite === undefined ? {} : { showOnWebsite };
}

/**
 * True when the flag is supplied and every other changed argument is
 * undefined, so a field added to `updateEvent` later is covered automatically.
 */
function isWebsiteOnlyChange(
	showOnWebsite: boolean | undefined,
	changes: Record<string, unknown>
): boolean {
	return (
		showOnWebsite !== undefined &&
		Object.values(changes).every((value) => value === undefined)
	);
}

export const updateEvent = can("manage")
	.the("Events")
	.viaCli({
		command: "events.update",
		entity: "event",
		done: "updated",
		action: "update",
		target: "eventId",
		describe:
			"Change an event's name, times, description, link, picture, TV and website settings.",
		whenToUse:
			"Use when an announced event changes time, details, picture or visibility. A time change reschedules its reminders and a replaced picture is deleted, once a board member approves. To remove an event, use events delete.",
		approval: ["notify", "delete"],
		next: ["events.list"],
	})
	.asMutation({
		args: {
			eventId: v.id("events"),
			name: v.optional(v.string()),
			startsAtLocal: v.optional(v.string()),
			endsAtLocal: v.optional(v.string()),
			// Blank or null removes it
			description: clearable(v.string()),
			// An http(s) registration page; null (or blank) removes it
			link: clearable(v.string()),
			// null removes the picture
			pictureId: clearable(v.id("_storage")),
			showOnTv: v.optional(v.boolean()),
			showOnWebsite: v.optional(v.boolean()),
			// Zoned IXDTF; null resets the cutoff to the default
			tvUntilLocal: clearable(v.string()),
		},
		handler: async (context, args): Promise<void> => {
			const { eventId, showOnWebsite, ...changes } = args;
			const {
				description,
				link,
				pictureId,
				showOnTv,
				tvUntilLocal,
				...fields
			} = changes;
			unwrap(checkLength(fields.name, NAME_MAX));
			unwrap(
				checkLength(
					normalizeText(description) ?? undefined,
					DESCRIPTION_MAX
				)
			);
			const existing = await getOrRefuse(context.db, eventId, {
				type: "EventNotFound",
			});
			// Each sheet field commits on its own, so merge the supplied field(s)
			// over the current row and validate the RESULT — a lone Starts edit must
			// not be allowed to invert the interval, and the name must not go blank.
			const name = unwrap(
				requiredText<EventsError>(fields.name ?? existing.name, {
					type: "EventNameRequired",
				})
			);
			// Patch a time field only when the caller supplied its `*Local`: each
			// sheet field autosaves on its own, so a lone Starts edit must leave
			// Ends (and its cached epoch) exactly as they were, and vice versa.
			const { startsAt, endsAt } = mergedEventTimes(existing, fields);
			if (startsAt > endsAt) refuse({ type: "EventStartAfterEnd" });
			const extra = await tvFieldsPatch(context, existing, {
				description,
				link,
				pictureId,
				showOnTv,
				tvUntilLocal,
			});
			const patch = {
				name,
				...websiteFlagPatch(showOnWebsite),
				...timeFieldsPatch(fields, { startsAt, endsAt }),
				...extra,
			};
			await context.db.patch(eventId, patch);
			const updated = await context.db.get(eventId);
			invariant(updated, "event vanished during its own update");
			// The epoch is the logged time field; its *Local mirror is the same change
			// and would double the entry. The description logs as a field name only.
			const edits = fieldChanges(
				"events",
				existing,
				withoutLocalMirrors(patch)
			);
			if (edits.length > 0)
				await logActivity(context, {
					kind: "event.updated",
					actorId: context.viewer._id,
					entity: entityKey("events", eventId),
					label: updated.name,
					details: updateDetails(edits),
				});
			// Every other field here can change the TV slide; an event never on the
			// TV has none. The website flag alone is not on the slide.
			if (
				!isWebsiteOnlyChange(showOnWebsite, changes) &&
				touchesTv(existing, updated)
			)
				await scheduleEventTvSync(context, updated);
			// Only a time change moves the reminders; the name is read when they fire.
			if (
				fields.startsAtLocal === undefined &&
				fields.endsAtLocal === undefined
			)
				return;
			await scheduleEventReminders(context, updated);
		},
	});

/** Most events the website listing reads in one query. */
const WEBSITE_EVENTS_MAX = 200;

/** An event as the public website sees it: public fields only. */
export type WebsiteEvent = {
	name: string;
	description: string | undefined;
	startsAt: number;
	endsAt: number;
	link: string | undefined;
};

/** Events the board published on the public website. Public fields only. */
export const listWebsiteEvents = internalQuery({
	args: {},
	handler: async (context): Promise<WebsiteEvent[]> => {
		const rows = await context.db
			.query("events")
			.withIndex("by_showOnWebsite", (index) =>
				index.eq("showOnWebsite", true)
			)
			// Newest first, so the cap drops the oldest events.
			.order("desc")
			.take(WEBSITE_EVENTS_MAX);
		return rows.map((row) => ({
			name: row.name,
			description: row.description,
			startsAt: row.startsAt,
			endsAt: row.endsAt,
			link: row.link,
		}));
	},
});

/**
 * An event's confirmed attendees, newest first, with names resolved. Each
 * row is a distinct person, so each name is read once and no cache is kept.
 */
export const listEventAttendees = can("manage")
	.the("Events")
	.viaCli({
		command: "events.list-attendees",
		entity: "event attendee",
		done: "listed",
		action: "list",
		target: "none",
		row: { label: "name", facts: ["confirmedAt"] },
		describe:
			"List an event's confirmed attendees, newest first, with their names.",
		whenToUse:
			"Use when the board asks who came to or is booked for a specific event. Pass the event id from events list.",
	})
	.asQuery({
		args: { eventId: v.id("events") },
		handler: async (
			context,
			{ eventId }
		): Promise<
			{
				personId: Id<"people">;
				name: string;
				email: string;
				confirmedAt: number;
			}[]
		> => {
			// Bounded like the delete sweep: turnout is unbounded in principle, so
			// cap the roster the sheet loads rather than risk a transaction /
			// response-size limit on a popular event. ATTENDEE_ROSTER_CAP is far above
			// any real J-floor event; a larger roster would want true pagination.
			const rows = await context.db
				.query("eventAttendance")
				.withIndex("by_event", (range) => range.eq("eventId", eventId))
				.take(ATTENDEE_ROSTER_CAP);
			const out = await asyncMap(rows, async (row) => {
				const person = await context.db.get(row.personId);
				return person
					? {
							personId: row.personId,
							name: displayName(person),
							email: person.email,
							confirmedAt: row.confirmedAt,
						}
					: null;
			});
			return (
				out
					.filter(
						(
							attendance
						): attendance is NonNullable<typeof attendance> =>
							attendance !== null
					)
					// oxlint-disable-next-line eslint/id-length -- conventional comparator parameter names
					.sort((a, b) => b.confirmedAt - a.confirmedAt)
			);
		},
	});

export const getEventPublic = publicEndpoint.asQuery({
	args: { eventId: v.id("events") },
	handler: async (
		context,
		{ eventId }
	): Promise<{
		name: string;
		startsAt: number;
		endsAt: number;
		startsAtLocal: string;
		endsAtLocal: string;
		ended: boolean;
	} | null> => {
		const event = await context.db.get(eventId);
		if (!event) return null;
		return {
			name: event.name,
			startsAt: event.startsAt,
			endsAt: event.endsAt,
			startsAtLocal: event.startsAtLocal,
			endsAtLocal: event.endsAtLocal,
			// Hard stop, no grace: every public grant point (registerVisitor,
			// confirmVisitorByToken, confirmEventInviteByToken, checkInToEvent)
			// treats an event as closed the instant Date.now() passes endsAt.
			ended: !eventLive(event, Date.now()),
		};
	},
});

export const generateEventPictureUploadUrl = can("manage")
	.the("Events")
	.viaCli({
		command: "events.picture-upload-url",
		entity: "event picture",
		done: "prepared",
		action: "prepare",
		target: "none",
		describe: "Create a one-time address for uploading an event picture.",
		whenToUse:
			"Use before attaching a picture to an event. Upload the file to this address, then set the picture with events update.",
		approval: [],
		next: ["events.update"],
	})
	.asMutation({
		args: {},
		handler: (context): Promise<string> => boardUploadUrl(context),
	});

/** Drops an upload the form abandoned, unless an event or a TV slide holds it. */
export const discardEventPictureUpload = can("manage")
	.the("Events")
	.viaCli({
		command: "events.discard-picture-upload",
		entity: "event picture",
		done: "discarded",
		action: "discard",
		target: "none",
		describe:
			"Discard an event picture upload that was abandoned before it was attached.",
		whenToUse:
			"Use when a picture upload was started but the event form was closed without saving, so the stray file is removed. It does nothing to a picture an event or TV slide already uses.",
		approval: [],
	})
	.asMutation({
		args: { fileId: v.id("_storage") },
		handler: (context, { fileId }): Promise<void> =>
			discardUnheldUpload(context, fileId),
	});

export const getEventPictureUrl = can("view")
	.the("Events")
	.viaCli({
		command: "events.picture-url",
		entity: "event picture",
		done: "shown",
		action: "show",
		target: "none",
		describe: "Get the address of an event's picture.",
		whenToUse:
			"Use when someone asks for the picture of a specific event, for example to share it. Pass the event id from events list.",
	})
	.asQuery({
		args: { eventId: v.id("events") },
		handler: async (context, { eventId }): Promise<string | null> => {
			const event = await context.db.get(eventId);
			return event?.pictureId
				? await context.storage.getUrl(event.pictureId)
				: null;
		},
	});
