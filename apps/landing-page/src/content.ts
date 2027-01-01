import { parseUrl } from "@j-os/result";

export const metrics = [
	{ value: 150, prefix: "", suffix: "+", label: "founders" },
	{ value: 60, prefix: "", suffix: "+", label: "companies" },
	{ value: 80, prefix: "$", suffix: "M+", label: "raised" },
	{ value: 30, prefix: "", suffix: "+", label: "events" },
];
export type HouseEvent = {
	title: string;
	start: string;
	end: string;
	description: string;
	location?: string;
	registration?: string;
};
export type WebsiteEvent = {
	name: string;
	startsAt: number;
	endsAt: number;
	description?: string;
	location?: string;
	link?: string;
};
/** The normalised URL when `link` is an absolute http(s) URL, else `undefined`. */
export function httpLink(link: string | undefined) {
	return parseUrl(link ?? "")
		.map((url) =>
			url.protocol === "http:" || url.protocol === "https:"
				? url.href
				: undefined
		)
		.unwrapOr(undefined);
}
export function toHouseEvent(item: WebsiteEvent): HouseEvent {
	const registration = httpLink(item.link);
	const trimmedLocation = item.location?.trim();
	const location =
		trimmedLocation !== undefined && trimmedLocation !== ""
			? trimmedLocation
			: undefined;
	return {
		title: item.name,
		start: new Date(item.startsAt).toISOString(),
		end: new Date(item.endsAt).toISOString(),
		description: item.description ?? "",
		...(location !== undefined && { location }),
		...(registration !== undefined && { registration }),
	};
}
/** A number `Date` can format: finite and inside its range. */
function isTimestamp(value: unknown): value is number {
	return (
		typeof value === "number" && Number.isFinite(new Date(value).getTime())
	);
}
function isOptionalString(value: unknown): boolean {
	return value === undefined || typeof value === "string";
}

function isWebsiteEvent(item: unknown): item is WebsiteEvent {
	if (typeof item !== "object" || item === null) return false;
	const { name, startsAt, endsAt, description, location, link } =
		item as Record<string, unknown>;
	return (
		typeof name === "string" &&
		isTimestamp(startsAt) &&
		isTimestamp(endsAt) &&
		isOptionalString(description) &&
		isOptionalString(location) &&
		isOptionalString(link)
	);
}
/** The website list from an untrusted JSON value: `undefined` when it is not a list; malformed rows are dropped so one bad row cannot fail the build or the page. */
export function parseHouseEvents(value: unknown): HouseEvent[] | undefined {
	return Array.isArray(value)
		? value
				.filter((item) => isWebsiteEvent(item))
				.map((item) => toHouseEvent(item))
		: undefined;
}
/** How many past events the "Recent highlights" list shows; older ticked events stay in the app only. */
export const RECENT_HIGHLIGHTS_MAX = 6;
export function eventGroups(items: HouseEvent[], now: number) {
	return {
		upcoming: items
			.filter((item) => Date.parse(item.end) > now)
			.sort((aa, bb) => Date.parse(aa.start) - Date.parse(bb.start)),
		recent: items
			.filter((item) => Date.parse(item.end) <= now)
			.sort((aa, bb) => Date.parse(bb.start) - Date.parse(aa.start))
			.slice(0, RECENT_HIGHLIGHTS_MAX),
	};
}
export function eventState(event: HouseEvent, now: number) {
	if (Date.parse(event.end) <= now) return "Past event";
	return event.registration ? "Registration open" : "Upcoming";
}
function zurichFormat(value: string, options: Intl.DateTimeFormatOptions) {
	return new Intl.DateTimeFormat("en-GB", {
		timeZone: "Europe/Zurich",
		...options,
	}).format(new Date(value));
}
export function eventDay(value: string) {
	return zurichFormat(value, { day: "numeric" });
}
export function eventMonth(value: string) {
	return zurichFormat(value, { month: "short" });
}
export function eventTime(value: string) {
	return zurichFormat(value, {
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
	});
}
