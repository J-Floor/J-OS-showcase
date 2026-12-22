import { parseJson } from "@j-os/result";

import type { Chat } from "../chat.ts";
import { EVENT_KINDS } from "../contract.ts";
import type { KnownEvent } from "../pipeline/events.ts";
import { MS_PER_DAY } from "../pipeline/shared.ts";

/** The note that keeps the events posted in the last 30 days. */
const KNOWN_KEY = "knownEvents";
/** How many days a posted event stays known. */
const RETENTION_DAYS = 30;
const RETENTION_MS = RETENTION_DAYS * MS_PER_DAY;

const EVENT_KIND_SET = new Set<unknown>(EVENT_KINDS);

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function isEventPayload(payload: unknown): boolean {
	return (
		isRecord(payload) &&
		typeof payload.name === "string" &&
		typeof payload.eventKind === "string" &&
		EVENT_KIND_SET.has(payload.eventKind) &&
		typeof payload.dateAgreed === "boolean" &&
		typeof payload.timeGuessed === "boolean" &&
		typeof payload.atJfloorScore === "number"
	);
}

function isKnownEvent(value: unknown): value is KnownEvent {
	return (
		isRecord(value) &&
		EVENT_KIND_SET.has(value.baseKind) &&
		typeof value.sourceKey === "string" &&
		typeof value.postedAt === "number" &&
		typeof value.confidence === "number" &&
		Array.isArray(value.citedMessageIds) &&
		value.citedMessageIds.every((id) => typeof id === "string") &&
		isEventPayload(value.payload)
	);
}

/** The events posted in the last 30 days; an entry that does not fit the shape is dropped. */
export function knownEventsOf(chat: Chat): KnownEvent[] {
	return parseJson(chat.notes.get(KNOWN_KEY) ?? "[]")
		.map((parsed) =>
			Array.isArray(parsed)
				? parsed.filter((event) => isKnownEvent(event))
				: []
		)
		.unwrapOr([]);
}

/** Keeps the events that went out, replacing the ones with the same key, and drops the ones older than 30 days. */
export function keepKnownEvents(
	chat: Chat,
	posted: KnownEvent[],
	now: number
): void {
	const replaced = new Set(posted.map((event) => event.sourceKey));
	const kept = knownEventsOf(chat).filter(
		(event) =>
			!replaced.has(event.sourceKey) &&
			event.postedAt >= now - RETENTION_MS
	);
	chat.notes.set(KNOWN_KEY, JSON.stringify([...kept, ...posted]));
}
