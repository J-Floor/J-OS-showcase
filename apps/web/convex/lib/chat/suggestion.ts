/* oxlint-disable eslint/max-lines -- the bot's batch readers and the event zoning are one cohesive module: each reader is the shape check its route answers with */
import { type Infer, v } from "convex/values";

import type { Doc, Id } from "../../_generated/dataModel";
import { eventLink } from "../events/link.ts";
import { composeZoned, SITE_TIMEZONE } from "../time.ts";
import { DESCRIPTION_MAX, NAME_MAX } from "../validate.ts";

import {
	BATCH_MAX,
	CITED_MAX,
	LINK_MAX,
	NAME_FIELD_MAX,
	SENDER_KEY_MAX,
	SOURCE_KEY_MAX,
	TEXT_MAX,
} from "./constants.ts";

const EVENT_KIND_VALUES = ["new", "change", "cancel"] as const;

const eventKind = v.union(...EVENT_KIND_VALUES.map((kind) => v.literal(kind)));

/** What a suggestion is about. */
export const suggestionKind = v.union(
	v.literal("event"),
	v.literal("congrats"),
	v.literal("opinion")
);

/** How many suggestions of each kind: the bot's run counts and a batch's new rows. */
export const suggestionCounts = v.object({
	event: v.number(),
	congrats: v.number(),
	opinion: v.number(),
});

const citedFields = {
	messageId: v.string(),
	sentAt: v.number(),
	senderName: v.string(),
	text: v.string(),
	/** The bot's speaker number in the thread, 0-based: one colour per speaker on the slide. */
	speaker: v.optional(v.number()),
	/** The bot doubts this message is part of the opinion. */
	isDoubted: v.optional(v.boolean()),
};

/** What the bot sends: `senderKey` stands for the sender's phone number. */
const citedInput = v.object({
	...citedFields,
	senderKey: v.optional(v.string()),
});

/** What is stored: the person whose number matched, never the key. */
export const citedMessage = v.object({
	...citedFields,
	senderId: v.optional(v.id("people")),
});

/** What an event suggestion says besides its times: the same from the bot and in the table. */
const eventDetails = {
	name: v.string(),
	place: v.optional(v.string()),
	description: v.optional(v.string()),
	/** An https registration page, kept only when the app's link check takes it. */
	link: v.optional(v.string()),
	/** The event site the bot read it from, by name: "Luma". */
	foundOn: v.optional(v.string()),
	/** The event's page hides its place, and nobody said it is at J floor. */
	placeUnknown: v.optional(v.boolean()),
	eventKind,
	dateAgreed: v.boolean(),
	timeGuessed: v.boolean(),
	atJfloorScore: v.number(),
};

/** What the bot sends for an event: plain date and times; Convex zones them. `endDate` is set only when the end is not on `date` or the night after. */
const eventInput = v.object({
	...eventDetails,
	date: v.optional(v.string()),
	startTime: v.optional(v.string()),
	endTime: v.optional(v.string()),
	endDate: v.optional(v.string()),
});

const congratsPayload = v.object({
	founderName: v.string(),
	quote: v.string(),
	ask: v.optional(v.string()),
	milestoneType: v.string(),
});

const opinionPayload = v.object({ title: v.string() });

export const chatSuggestionInput = v.union(
	v.object({
		kind: v.literal("event"),
		sourceKey: v.string(),
		confidence: v.number(),
		citedMessages: v.array(citedInput),
		payload: eventInput,
	}),
	v.object({
		kind: v.literal("congrats"),
		sourceKey: v.string(),
		confidence: v.number(),
		citedMessages: v.array(citedInput),
		payload: congratsPayload,
	}),
	v.object({
		kind: v.literal("opinion"),
		sourceKey: v.string(),
		confidence: v.number(),
		citedMessages: v.array(citedInput),
		payload: opinionPayload,
	})
);
export const chatStatus = v.object({
	connected: v.boolean(),
	loggedOut: v.boolean(),
	lastMessageAt: v.optional(v.number()),
	lastRunAt: v.optional(v.number()),
	counts: suggestionCounts,
});

/** What the bot posts after a run: its status, and whether the run finished. */
export const chatHeartbeat = v.object({
	...chatStatus.fields,
	// Absent from a bot released before 2026-12-27. Make it required once the
	// bot's server runs a newer release.
	outcome: v.optional(v.union(v.literal("done"), v.literal("failed"))),
});

/** The stored event payload: zoned times. `matchedEventId` is set by Convex
 *  itself, on a change or cancellation of an event the board approved. */
export const storedEventPayload = v.object({
	...eventDetails,
	startsAtLocal: v.optional(v.string()),
	endsAtLocal: v.optional(v.string()),
	matchedEventId: v.optional(v.id("events")),
});
export const storedPayload = v.union(
	v.object({ kind: v.literal("event"), event: storedEventPayload }),
	v.object({
		kind: v.literal("congrats"),
		congrats: v.object({
			...congratsPayload.fields,
			founderId: v.optional(v.id("people")),
			/** The first link the cited messages posted, when the board put the slide on the TV. */
			link: v.optional(v.string()),
		}),
	}),
	v.object({ kind: v.literal("opinion"), opinion: opinionPayload })
);
export const suggestionStatus = v.union(
	v.literal("pending"),
	v.literal("approved"),
	v.literal("rejected"),
	v.literal("done")
);

/** The bot's batch: the suggestions that fit, and how many did not. */
export type ParsedBatch = {
	suggestions: ChatSuggestionInput[];
	skipped: number;
};
export type ChatSuggestionInput = Infer<typeof chatSuggestionInput>;
export type ChatHeartbeat = Infer<typeof chatHeartbeat>;
export type SuggestionCounts = Infer<typeof suggestionCounts>;
export type EventInput = Infer<typeof eventInput>;
export type StoredEvent = Omit<
	Infer<typeof storedEventPayload>,
	"matchedEventId"
>;
export type SuggestionKind = Infer<typeof suggestionKind>;
export type StoredPayload = Infer<typeof storedPayload>;

/** Truncates `text` to at most `max` characters at a whole-word boundary without adding new characters. */
function sliceAtWord(text: string, max: number): string {
	if (text.length <= max) return text;
	const head = text.slice(0, max);
	const space = head.lastIndexOf(" ");
	return (space > 0 ? head.slice(0, space) : head).trimEnd();
}

function congratsFounder(
	last: Doc<"chatSuggestions">["citedMessages"][number] | undefined
) {
	if (!last) return { founderName: "Founder" };
	return {
		founderName: last.senderName,
		...(last.senderId ? { founderId: last.senderId } : {}),
	};
}

function congratsFromRow(
	row: Pick<Doc<"chatSuggestions">, "payload" | "citedMessages">
): StoredPayload {
	const last = row.citedMessages.at(-1);
	const quote = last
		? sliceAtWord(last.text, DESCRIPTION_MAX)
		: suggestionSummary(row.payload).slice(0, DESCRIPTION_MAX);
	return {
		kind: "congrats",
		congrats: {
			...congratsFounder(last),
			milestoneType: "other",
			quote,
		},
	};
}

/** Converts a pending suggestion's payload into the initial payload for `targetKind`. */
export function convertPayload(
	row: Pick<Doc<"chatSuggestions">, "payload" | "citedMessages">,
	targetKind: SuggestionKind
): StoredPayload {
	const summary = suggestionSummary(row.payload).slice(0, NAME_MAX);
	if (targetKind === "opinion") {
		return { kind: "opinion", opinion: { title: summary || "Opinion" } };
	}
	if (targetKind === "event") {
		return {
			kind: "event",
			event: {
				name: summary || "Untitled event",
				eventKind: "new",
				dateAgreed: false,
				timeGuessed: false,
				atJfloorScore: 0,
			},
		};
	}
	return congratsFromRow(row);
}

/** The activity-log label of a suggestion: its event name, its opinion title,
 *  or the milestone of a congrats. Never the founder, the quote, the ask or a
 *  cited message: those are free text and stay out of the log. */
export function suggestionLabel(suggestion: {
	payload: StoredPayload;
}): string {
	const { payload } = suggestion;
	if (payload.kind === "event") return payload.event.name;
	if (payload.kind === "opinion") return payload.opinion.title;
	return `Congrats suggestion: ${payload.congrats.milestoneType}`;
}

/** Who a suggestion comes from: the one sender it cites, or how many people a
 *  thread has. Null once an approved event no longer keeps its messages. */
export function suggestionSource(
	cited: Infer<typeof citedMessage>[]
): { name: string; id?: Id<"people"> } | { people: number } | null {
	const last = cited.at(-1);
	if (!last) return null;
	const people = new Set(
		cited.map((message) => message.senderId ?? message.senderName)
	).size;
	return people > 1
		? { people }
		: {
				name: last.senderName,
				...(last.senderId ? { id: last.senderId } : {}),
			};
}

/** One line saying what a suggestion is about, in the chat's own words. */
export function suggestionSummary(payload: StoredPayload): string {
	if (payload.kind === "event") return payload.event.name;
	return payload.kind === "opinion"
		? payload.opinion.title
		: payload.congrats.quote;
}

const ISO_DATE_LENGTH = 10;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function isRealDate(date: string): boolean {
	if (!ISO_DATE.test(date)) return false;
	const parsed = new Date(`${date}T00:00:00Z`);
	return (
		!Number.isNaN(parsed.getTime()) &&
		parsed.toISOString().slice(0, ISO_DATE_LENGTH) === date
	);
}

/** The zoned end: a real `endDate` that ends after the start, else the same day, else the next day. */
function endOf(
	start: { utc: number },
	plan: { date: string; endDate: string | undefined; endTime: string }
) {
	const { date, endDate, endTime } = plan;
	if (endDate !== undefined && isRealDate(endDate)) {
		const ended = composeZoned(endDate, endTime, SITE_TIMEZONE);
		if (ended.utc > start.utc) return ended;
	}
	const sameDay = composeZoned(date, endTime, SITE_TIMEZONE);
	if (sameDay.utc > start.utc) return sameDay;
	const next = new Date(`${date}T00:00:00Z`);
	next.setUTCDate(next.getUTCDate() + 1);
	return composeZoned(
		next.toISOString().slice(0, ISO_DATE_LENGTH),
		endTime,
		SITE_TIMEZONE
	);
}

/** Zone the bot's plain date and times in the site's time zone. A real `endDate` that ends after the start is the end's day. Otherwise an end before the start is the next day. A date or time that is not a real ISO date or 24-hour HH:MM counts as missing, so the event is stored without times; a bad `endDate` counts as missing too. */
export function toStoredEvent(input: EventInput): StoredEvent {
	const { date, startTime, endTime, endDate, ...rest } = input;
	if (
		!date ||
		!startTime ||
		!endTime ||
		!isRealDate(date) ||
		!CLOCK_TIME.test(startTime) ||
		!CLOCK_TIME.test(endTime)
	)
		return rest;
	const start = composeZoned(date, startTime, SITE_TIMEZONE);
	const end = endOf(start, { date, endDate, endTime });
	return { ...rest, startsAtLocal: start.local, endsAtLocal: end.local };
}

// --- Shape checks for the HTTP routes --------------------------------------
// The routes answer 400 on a body that does not fit, so each reader is by
// hand: every field typed, every length capped. Each reader rebuilds the
// object from its known fields, so an unknown key is dropped (the bot may be
// newer than the server) and never reaches the strict mutation validator.
// That validator stays the last line of defence.

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A string within `max`. Both sides cap UTF-16 length; Convex also accepts
 *  code-point length, so an emoji counts once here. */
function isString(value: unknown, max: number): value is string {
	return (
		typeof value === "string" &&
		(value.length <= max || Array.from(value).length <= max)
	);
}

function isOptionalString(value: unknown, max: number): boolean {
	return value === undefined || isString(value, max);
}

function isNumber(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

function isOptionalNumber(value: unknown): boolean {
	return value === undefined || isNumber(value);
}

function isOptionalBoolean(value: unknown): boolean {
	return value === undefined || typeof value === "boolean";
}

/** The listed keys of `source` that are set, so no key holds undefined. */
function definedOnly(source: Json, keys: readonly string[]): Json {
	return Object.fromEntries(
		keys
			.filter((key) => source[key] !== undefined)
			.map((key) => [key, source[key]])
	);
}

const EVENT_KINDS = new Set<string>(EVENT_KIND_VALUES);

type CitedInput = Infer<typeof citedInput>;

function readCited(value: unknown): CitedInput | null {
	if (
		!isObject(value) ||
		!isString(value.messageId, NAME_FIELD_MAX) ||
		!isNumber(value.sentAt) ||
		!isString(value.senderName, NAME_FIELD_MAX) ||
		!isString(value.text, TEXT_MAX) ||
		!isOptionalString(value.senderKey, SENDER_KEY_MAX) ||
		!isOptionalNumber(value.speaker) ||
		!isOptionalBoolean(value.isDoubted)
	)
		return null;
	return {
		...definedOnly(value, ["senderKey", "speaker", "isDoubted"]),
		messageId: value.messageId,
		sentAt: value.sentAt,
		senderName: value.senderName,
		text: value.text,
	};
}

const EVENT_OPTIONAL = ["date", "startTime", "endTime", "place"];

function validEventStrings(value: Json): boolean {
	return (
		isString(value.name, NAME_FIELD_MAX) &&
		EVENT_OPTIONAL.every((key) =>
			isOptionalString(value[key], NAME_FIELD_MAX)
		)
	);
}

function validEventFlags(value: Json): boolean {
	return (
		typeof value.eventKind === "string" &&
		EVENT_KINDS.has(value.eventKind) &&
		typeof value.dateAgreed === "boolean" &&
		typeof value.timeGuessed === "boolean" &&
		isNumber(value.atJfloorScore)
	);
}

/** A link the bot sent, when it is https and the app's link check keeps it; else undefined. */
function storedLink(value: unknown): string | undefined {
	if (typeof value !== "string" || value.length > LINK_MAX) return undefined;
	const kept = eventLink(value);
	if (kept.isErr() || kept.value === undefined) return undefined;
	return kept.value.startsWith("https://") ? kept.value : undefined;
}

/** The bot's newer event fields. Each one that does not fit is left out alone, so the suggestion itself stays. */
function eventExtras(value: Json): Json {
	const link = storedLink(value.link);
	return {
		...(isString(value.endDate, ISO_DATE_LENGTH) && {
			endDate: value.endDate,
		}),
		...(isString(value.description, DESCRIPTION_MAX) && {
			description: value.description,
		}),
		...(link !== undefined && { link }),
		...(value.placeUnknown === true && { placeUnknown: true }),
		...(isString(value.foundOn, NAME_FIELD_MAX) && {
			foundOn: value.foundOn,
		}),
	};
}

function readEventPayload(value: unknown): EventInput | null {
	if (
		!isObject(value) ||
		!validEventStrings(value) ||
		!validEventFlags(value)
	)
		return null;
	return {
		...definedOnly(value, EVENT_OPTIONAL),
		...eventExtras(value),
		name: value.name,
		eventKind: value.eventKind,
		dateAgreed: value.dateAgreed,
		timeGuessed: value.timeGuessed,
		atJfloorScore: value.atJfloorScore,
	} as EventInput;
}

type CongratsPayload = Extract<
	ChatSuggestionInput,
	{ kind: "congrats" }
>["payload"];

function readCongratsPayload(value: unknown): CongratsPayload | null {
	if (
		!isObject(value) ||
		!isString(value.founderName, NAME_FIELD_MAX) ||
		!isString(value.quote, TEXT_MAX) ||
		!isOptionalString(value.ask, TEXT_MAX) ||
		!isString(value.milestoneType, NAME_FIELD_MAX)
	)
		return null;
	return {
		...definedOnly(value, ["ask"]),
		founderName: value.founderName,
		quote: value.quote,
		milestoneType: value.milestoneType,
	};
}

function readOpinionPayload(value: unknown): { title: string } | null {
	return isObject(value) && isString(value.title, NAME_FIELD_MAX)
		? { title: value.title }
		: null;
}

function readCitedList(value: unknown): CitedInput[] | null {
	const list =
		Array.isArray(value) && value.length <= CITED_MAX
			? value.map((raw) => readCited(raw))
			: [null];
	return list.every((item) => item !== null) ? list : null;
}

const PAYLOAD_READERS: Record<string, (value: unknown) => unknown> = {
	event: readEventPayload,
	congrats: readCongratsPayload,
	opinion: readOpinionPayload,
};

function readSuggestion(value: unknown): ChatSuggestionInput | null {
	if (
		!isObject(value) ||
		typeof value.kind !== "string" ||
		!Object.hasOwn(PAYLOAD_READERS, value.kind) ||
		!isString(value.sourceKey, SOURCE_KEY_MAX) ||
		!isNumber(value.confidence)
	)
		return null;
	const citedMessages = readCitedList(value.citedMessages);
	const payload = PAYLOAD_READERS[value.kind](value.payload);
	return citedMessages && payload
		? ({
				kind: value.kind,
				sourceKey: value.sourceKey,
				confidence: value.confidence,
				citedMessages,
				payload,
			} as ChatSuggestionInput)
		: null;
}

/**
 * The bot's batch, each suggestion rebuilt from its known fields. A suggestion
 * that breaks the shape or a cap is skipped and counted, so one bad item does
 * not hold back the rest. Null only when the body itself does not fit: not an
 * object, no suggestions list, or more than BATCH_MAX of them.
 */
export function parseBatch(value: unknown): ParsedBatch | null {
	if (!isObject(value)) return null;
	const { suggestions } = value;
	if (!Array.isArray(suggestions) || suggestions.length > BATCH_MAX)
		return null;
	const read: ChatSuggestionInput[] = [];
	for (const raw of suggestions) {
		const suggestion = readSuggestion(raw);
		if (suggestion) read.push(suggestion);
	}
	return { suggestions: read, skipped: suggestions.length - read.length };
}

function isOptionalOutcome(value: unknown): value is ChatHeartbeat["outcome"] {
	return value === undefined || value === "done" || value === "failed";
}

/** The counts of a heartbeat, rebuilt from the known kinds, else null. */
function readCounts(value: unknown): SuggestionCounts | null {
	if (!isObject(value)) return null;
	const { event, congrats, opinion } = value;
	return isNumber(event) && isNumber(congrats) && isNumber(opinion)
		? { event, congrats, opinion }
		: null;
}

/** The bot's heartbeat, rebuilt from its known fields, when it fits the shape, else null. */
export function parseHeartbeat(value: unknown): ChatHeartbeat | null {
	if (!isObject(value)) return null;
	const counts = readCounts(value.counts);
	if (
		typeof value.connected !== "boolean" ||
		typeof value.loggedOut !== "boolean" ||
		!isOptionalNumber(value.lastMessageAt) ||
		!isOptionalNumber(value.lastRunAt) ||
		counts === null ||
		!isOptionalOutcome(value.outcome)
	)
		return null;
	return {
		connected: value.connected,
		loggedOut: value.loggedOut,
		...definedOnly(value, ["lastMessageAt", "lastRunAt"]),
		...(value.outcome !== undefined && { outcome: value.outcome }),
		counts,
	};
}
