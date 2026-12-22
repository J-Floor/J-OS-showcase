import type { StoredMessage } from "../chat.ts";
import {
	CITED_MAX,
	type CitedMessage,
	type EventPayload,
} from "../contract.ts";
import { isJfloor, isOnlyTheArea } from "../place.ts";

import { fillTimes } from "./dates.ts";
import { citedMessage } from "./shared.ts";

/** What the two extractors found in one message. Absent fields stay undefined so a merge can keep the old value. */
export type EventDraft = {
	name?: string;
	date?: string;
	time?: string;
	endTime?: string;
	place?: string;
	agreed: boolean;
};

type EventKind = EventPayload["eventKind"];
type Item = { eventKind: EventKind; atJfloorScore: number };
type Times = Pick<
	EventPayload,
	"date" | "startTime" | "endTime" | "dateAgreed" | "timeGuessed"
>;

/** A date the extractors disagree on replaces a date they agreed on only when the message announces a change. */
function usableDate(
	known: EventPayload,
	draft: EventDraft,
	item: Item
): string | undefined {
	const isWeakerDate =
		!draft.agreed && known.dateAgreed && known.date !== undefined;
	return isWeakerDate && item.eventKind !== "change" ? undefined : draft.date;
}

/** Times on the date this message settles: a kept start stays when the message gives no new time. */
function timesOnDate(
	known: EventPayload,
	draft: EventDraft,
	date: string
): Times {
	const isStartKept =
		!draft.time && !known.timeGuessed && known.startTime !== undefined;
	if (!isStartKept) {
		return {
			...fillTimes(date, draft.time, draft.endTime),
			dateAgreed: draft.agreed,
		};
	}
	const endTime = draft.endTime ?? known.endTime;
	return {
		date,
		...(known.startTime !== undefined && { startTime: known.startTime }),
		...(endTime !== undefined && { endTime }),
		timeGuessed: false,
		dateAgreed: draft.agreed,
	};
}

function mergeTimes(known: EventPayload, draft: EventDraft, item: Item): Times {
	const date = usableDate(known, draft, item);
	if (date) {
		return timesOnDate(known, draft, date);
	}
	if (draft.time && known.date) {
		return {
			...fillTimes(known.date, draft.time, draft.endTime),
			dateAgreed: known.dateAgreed,
		};
	}
	return {
		...(known.date !== undefined && { date: known.date }),
		...(known.startTime !== undefined && { startTime: known.startTime }),
		...(known.endTime !== undefined && { endTime: known.endTime }),
		dateAgreed: known.dateAgreed,
		timeGuessed: known.timeGuessed,
	};
}

/**
 * What the event is apart from its follow-ups: the first message's kind, made
 * "cancel" by a cancel and "new" again by an announcement after a cancel. A
 * change follow-up leaves it as it was, so a reminder after a change goes out
 * with the event's own kind, not as another change.
 */
export function nextBaseKind(
	base: EventKind | undefined,
	incoming: EventKind
): EventKind {
	if (base === undefined || incoming === "cancel") return incoming;
	return incoming === "new" && base === "cancel" ? "new" : base;
}

/** A change or cancel follow-up keeps its own kind: the bot cannot know whether the board approved the event, so Convex decides. A re-announcement takes the event's base kind; after a cancel it goes out as a change, so the board sees the event is back. */
function mergeKind(base: EventKind, incoming: EventKind): EventKind {
	if (incoming !== "new") return incoming;
	return base === "cancel" ? "change" : nextBaseKind(base, "new");
}

/** The new place, unless it adds nothing: it is only the city, or both are J floor and the known one has the address. */
function mergePlace(
	known: string | undefined,
	named: string | undefined
): string | undefined {
	if (known === undefined) return named;
	if (named === undefined || isOnlyTheArea(named)) return known;
	return isJfloor(known) && isJfloor(named) ? known : named;
}

/** The known payload without what a change makes stale: the endDate with a new date, placeUnknown once a place is named, and foundOn when the event moved away from what its page says. */
function withoutStale(
	known: EventPayload,
	changes: { date: boolean; placeNamed: boolean; moved: boolean }
): EventPayload {
	const { endDate, foundOn, placeUnknown, ...rest } = known;
	return {
		...rest,
		...(!changes.date && endDate !== undefined && { endDate }),
		...(!changes.moved && foundOn !== undefined && { foundOn }),
		...(!changes.placeNamed &&
			placeUnknown !== undefined && { placeUnknown }),
	};
}

/**
 * Convex replaces the payload on upsert, so a follow-up message must carry the
 * whole event: the known payload with every field the new message defines on top.
 */
export function mergePayload(
	known: EventPayload,
	baseKind: EventKind,
	draft: EventDraft,
	item: Item
): EventPayload {
	const times = mergeTimes(known, draft, item);
	const isDateChanged = times.date !== known.date;
	const place = mergePlace(known.place, draft.place);
	const isPlaceNamed =
		place !== undefined && place !== known.place && !isOnlyTheArea(place);
	const isMoved = isPlaceNamed && !isJfloor(place);
	return {
		...withoutStale(known, {
			date: isDateChanged,
			placeNamed: isPlaceNamed,
			moved: isMoved,
		}),
		name: draft.name ?? known.name,
		...(place !== undefined && { place }),
		...times,
		eventKind: mergeKind(baseKind, item.eventKind),
		atJfloorScore: Math.max(known.atJfloorScore, item.atJfloorScore),
	};
}

/** Old cited messages come back from the store; the newest 40 stay, oldest first. */
export function mergedCitations(
	citedMessageIds: string[],
	message: StoredMessage,
	lookup: (ids: string[]) => StoredMessage[]
): CitedMessage[] {
	const ids = [...new Set([...citedMessageIds, message.id])];
	const byId = new Map(lookup(ids).map((stored) => [stored.id, stored]));
	byId.set(message.id, message);
	return [...byId.values()]
		.sort((left, right) => left.sentAt - right.sentAt)
		.slice(-CITED_MAX)
		.map((stored) => citedMessage(stored));
}
