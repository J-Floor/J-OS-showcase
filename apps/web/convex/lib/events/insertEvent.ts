import { err, ok, type Result } from "neverthrow";

import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { scheduleEventReminders } from "../../notify/eventReminders.ts";
import type { EventsError } from "../errors/events.ts";
import type { InputError } from "../errors/input.ts";
import { refuse, unwrap } from "../result.ts";
import { SITE_TIMEZONE, utcFromLocal, zonedTimeZoneName } from "../time.ts";
import { checkNewPicture } from "../tv/checkImage.ts";
import { scheduleEventTvSync } from "../tv/eventSync.ts";
import {
	checkLength,
	DESCRIPTION_MAX,
	NAME_MAX,
	normalizeText,
	requiredText,
} from "../validate.ts";

import { eventLink } from "./link.ts";
import { checkLocation } from "./location.ts";

/** Reject a caller-supplied `*Local` whose embedded IXDTF zone is not the
 *  site's. A board caller could embed e.g. `[America/Los_Angeles]`; the table
 *  formats the cached epoch in Zurich while the sheet formats the stored
 *  zone, so they'd silently disagree. Reject at the mutation boundary
 *  instead. */
export function checkSiteZone(
	local: string
): Result<void, EventsError | InputError> {
	return zonedTimeZoneName(local).andThen((zone): Result<void, EventsError> =>
		zone === SITE_TIMEZONE ? ok() : err({ type: "EventTimesNotInSiteZone" })
	);
}

export type NewEvent = {
	name: string;
	startsAtLocal: string;
	endsAtLocal: string;
	description?: string;
	/** Off-site/partner venue; blank or J floor stores absent. */
	location?: string | undefined;
	createdBy: Id<"people">;
	/** An http(s) registration page; blank is no link. Checked as the board's edit checks it. */
	link?: string | undefined;
	/** A picture no other holder keeps. `heldBy` is the one suggestion that may hold it now: the row handing it over. */
	pictureId?: Id<"_storage"> | undefined;
	heldBy?: Id<"chatSuggestions"> | undefined;
	showOnTv?: boolean | undefined;
};

/** The link as stored: blank or absent is no link; otherwise the board's link check, which refuses. */
function linkOf(link: string | undefined): string | undefined {
	return link === undefined ? undefined : unwrap(eventLink(link));
}

/** The optional fields a new event takes from the board's or a suggestion's hand: its link, picture and TV flag. */
function tvFieldsOf(event: NewEvent, link: string | undefined) {
	return {
		...(link !== undefined && { link }),
		...(event.pictureId !== undefined && { pictureId: event.pictureId }),
		...(event.showOnTv !== undefined && { showOnTv: event.showOnTv }),
	};
}

/** Validate, insert, schedule reminders. The one way an event row is born. */
export async function insertEvent(
	context: MutationCtx,
	event: NewEvent
): Promise<Id<"events">> {
	// Trimmed and refused when blank: every birth of an event goes through here.
	const name = unwrap(
		requiredText<EventsError>(event.name, { type: "EventNameRequired" })
	);
	unwrap(checkLength(name, NAME_MAX));
	// Trimmed here too, so a blank description is stored as absent.
	const description = normalizeText(event.description) ?? undefined;
	if (description !== undefined)
		unwrap(checkLength(description, DESCRIPTION_MAX));
	const location = unwrap(checkLocation(event.location));
	const link = linkOf(event.link);
	if (event.pictureId !== undefined)
		await checkNewPicture(context, event.pictureId, event.heldBy);
	const tvFields = tvFieldsOf(event, link);
	unwrap(checkSiteZone(event.startsAtLocal));
	unwrap(checkSiteZone(event.endsAtLocal));
	// The zoned string is the source of truth; the epoch is a cache derived
	// from it server-side — never trust a client-sent epoch.
	const startsAt = utcFromLocal(event.startsAtLocal);
	const endsAt = utcFromLocal(event.endsAtLocal);
	if (startsAt > endsAt) refuse({ type: "EventStartAfterEnd" });
	const id = await context.db.insert("events", {
		createdBy: event.createdBy,
		startsAtLocal: event.startsAtLocal,
		endsAtLocal: event.endsAtLocal,
		...(description !== undefined && { description }),
		...(location !== undefined && { location }),
		...tvFields,
		name,
		startsAt,
		endsAt,
		createdAt: Date.now(),
	});
	const row = await context.db.get(id);
	if (row) await scheduleEventReminders(context, row);
	if (row?.showOnTv === true) await scheduleEventTvSync(context, row);
	return id;
}
