import {
	DESCRIPTION_MAX,
	NAME_FIELD_MAX,
	type EventPayload,
} from "../contract.ts";
import { clip } from "../pipeline/caps.ts";
import { MS_PER_DAY, zurichDateTime } from "../pipeline/shared.ts";

import { allowedUrl, jsonLdNodes } from "./web.ts";

/** What a page says about its event, every field checked for type and length. */
export type PageEvent = {
	name: string;
	startsAt: number;
	endsAt?: number;
	description?: string;
	venue?: string;
	street?: string;
	city?: string;
	region?: string;
	postalCode?: string;
	country?: string;
	image?: string;
	/** Held online only: there is no place. */
	isOnline?: boolean;
	cancelled: boolean;
};

const OURS_SCORE = 1;
const PLACE_UNKNOWN_SCORE = 0.5;
const PARTNER_SCORE = 0;

export type EventStanding = "ours" | "unknown" | "partner";

/** The at-J-floor score of a page's event: ours (1), hidden to check (0.5), or local off-site partner venue (0). */
function scoreOf(standing: EventStanding): number {
	if (standing === "ours") return OURS_SCORE;
	return standing === "unknown" ? PLACE_UNKNOWN_SCORE : PARTNER_SCORE;
}
const OFFSET = /(?:z|[+-]\d{2}:?\d{2})$/i;
const CANCELLED = /cancel/i;
const ONLINE_MODE = "OnlineEventAttendanceMode";
const DAY_LENGTH = 10;
const TIME_START = 11;
const TIME_END = 16;
const HOUR_END = 13;
const NOON = 12;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function textOf(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed === "" ? undefined : trimmed;
}

/** A date with its offset; without one the instant would depend on the server's clock zone. */
function instantOf(value: unknown): number | null {
	if (typeof value !== "string" || !OFFSET.test(value.trim())) return null;
	const time = Date.parse(value.trim());
	return Number.isFinite(time) ? time : null;
}

function isEventNode(node: Record<string, unknown>): boolean {
	const type = node["@type"];
	return type === "Event" || (Array.isArray(type) && type.includes("Event"));
}

/** The cover: a string, a list of strings or an object with a url; kept only when it is on one of the hosts. */
function imageOf(value: unknown, hosts: readonly string[]): string | undefined {
	let candidate: unknown = value;
	if (Array.isArray(value)) candidate = value[0];
	else if (isRecord(value)) candidate = value.url;
	if (typeof candidate !== "string") return undefined;
	return allowedUrl(candidate, hosts)?.href;
}

/** The venue, street, city, region and country of the event's location; each may be absent. */
function placeFieldsOf(
	node: Record<string, unknown>
): Partial<
	Pick<
		PageEvent,
		"venue" | "street" | "city" | "region" | "postalCode" | "country"
	>
> {
	const location = isRecord(node.location) ? node.location : {};
	const address = isRecord(location.address) ? location.address : {};
	const fields = {
		venue: textOf(location.name),
		street: textOf(address.streetAddress),
		city: textOf(address.addressLocality),
		region: textOf(address.addressRegion),
		postalCode: textOf(address.postalCode),
		country: textOf(address.addressCountry),
	};
	return Object.fromEntries(
		Object.entries(fields)
			.filter(
				(entry): entry is [string, string] => entry[1] !== undefined
			)
			.map(([key, value]) => [key, clip(value, NAME_FIELD_MAX)])
	);
}

/** schema.org says it by the attendance mode, or by a location that is a web address. */
function isOnlineOnly(node: Record<string, unknown>): boolean {
	const location = isRecord(node.location) ? node.location : {};
	return (
		textOf(node.eventAttendanceMode)?.endsWith(ONLINE_MODE) === true ||
		location["@type"] === "VirtualLocation"
	);
}

/** The schema.org Event of a page, or null when the page has none that can be read. Pictures only from `picturesOn`. */
export function pageEventOf(
	html: string,
	picturesOn: readonly string[]
): PageEvent | null {
	const node = jsonLdNodes(html).find((item) => isEventNode(item));
	if (!node) return null;
	const name = textOf(node.name);
	const startsAt = instantOf(node.startDate);
	if (name === undefined || startsAt === null) return null;
	const end = instantOf(node.endDate);
	const description = textOf(node.description);
	const image = imageOf(node.image, picturesOn);
	return {
		name: clip(name, NAME_FIELD_MAX),
		startsAt,
		...(end !== null && end >= startsAt && { endsAt: end }),
		...(description !== undefined && {
			description: clip(description, DESCRIPTION_MAX),
		}),
		...placeFieldsOf(node),
		...(isOnlineOnly(node) && { isOnline: true }),
		...(image !== undefined && { image }),
		cancelled: CANCELLED.test(textOf(node.eventStatus) ?? ""),
	};
}

function dayOf(zurich: string): string {
	return zurich.slice(0, DAY_LENGTH);
}

function timeOf(zurich: string): string {
	return zurich.slice(TIME_START, TIME_END);
}

/** The day after `date`, as YYYY-MM-DD. */
function nextDay(date: string): string {
	const day = Date.parse(`${date}T00:00:00Z`) + MS_PER_DAY;
	return new Date(day).toISOString().slice(0, DAY_LENGTH);
}

/** The end's day, only when the end is neither on the start's day nor before noon of the night after. */
function endDateOf(date: string, endZurich: string): string | undefined {
	const endDay = dayOf(endZurich);
	if (endDay === date) return undefined;
	const endHour = Number(endZurich.slice(TIME_START, HOUR_END));
	return endDay === nextDay(date) && endHour < NOON ? undefined : endDay;
}

export function placeTextOf(event: PageEvent): string | undefined {
	const parts = [event.venue, event.street, event.city].filter(
		(part): part is string => part !== undefined
	);
	return parts.length > 0
		? clip(parts.join(", "), NAME_FIELD_MAX)
		: undefined;
}

function endFieldsOf(
	date: string,
	endsAt: number | undefined
): { endTime?: string; endDate?: string } {
	if (endsAt === undefined) return {};
	const end = zurichDateTime(endsAt);
	const endDate = endDateOf(date, end);
	return {
		endTime: timeOf(end),
		...(endDate !== undefined && { endDate }),
	};
}

/** The suggestion's fields for an event: Zurich day and times, the page's own words, no model. `options.standing` controls `atJfloorScore`, `place`, and `placeUnknown`. */
export function payloadOf(
	event: PageEvent,
	link: string,
	foundOn: string,
	options: {
		standing?: EventStanding;
		canonicalPlace?: string | undefined;
	} = {}
): EventPayload {
	const standing = options.standing ?? "ours";
	const start = zurichDateTime(event.startsAt);
	const date = dayOf(start);
	const place =
		standing === "ours"
			? undefined
			: (options.canonicalPlace ?? placeTextOf(event));
	return {
		name: event.name,
		date,
		startTime: timeOf(start),
		...endFieldsOf(date, event.endsAt),
		...(place !== undefined && { place }),
		...(event.description !== undefined && {
			description: event.description,
		}),
		link,
		foundOn,
		...(standing === "unknown" && { placeUnknown: true as const }),
		eventKind: event.cancelled ? "cancel" : "new",
		dateAgreed: true,
		timeGuessed: false,
		atJfloorScore: scoreOf(standing),
	};
}
