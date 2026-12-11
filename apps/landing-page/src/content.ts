import { parseUrl } from "@j-os/result";

export const metrics = [
	{ value: 150, prefix: "", suffix: "+", label: "founders" },
	{ value: 60, prefix: "", suffix: "+", label: "companies" },
	{ value: 80, prefix: "$", suffix: "M+", label: "raised" },
	{ value: 30, prefix: "", suffix: "+", label: "events" },
];
export const photoSlots = [
	{
		title: "A moment shared",
		src: "/assets/community/community.webp",
		alt: "A large group gathered for a community portrait",
		width: 1920,
		height: 1384,
		position: "50% 72%",
		ratio: "wide",
	},
	{
		title: "Building alongside each other",
		src: "/assets/community/workspace.webp",
		alt: "People working at laptops around shared desks",
		width: 1280,
		height: 940,
		position: "40% 50%",
		ratio: "close",
	},
	{
		title: "A place to build",
		src: "/assets/community/lounge.webp",
		alt: "Black-and-white view of the lounge with sofas, plants, and the J wall mark",
		width: 768,
		height: 1024,
		position: "50% 60%",
		ratio: "space",
	},
];
export type HouseEvent = {
	title: string;
	start: string;
	end: string;
	description: string;
	registration?: string;
};
export type WebsiteEvent = {
	name: string;
	startsAt: number;
	endsAt: number;
	description?: string;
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
	return {
		title: item.name,
		start: new Date(item.startsAt).toISOString(),
		end: new Date(item.endsAt).toISOString(),
		description: item.description ?? "",
		...(registration !== undefined && { registration }),
	};
}
/** A number `Date` can format: finite and inside its range. */
function isTimestamp(value: unknown): value is number {
	return (
		typeof value === "number" && Number.isFinite(new Date(value).getTime())
	);
}
function isWebsiteEvent(item: unknown): item is WebsiteEvent {
	if (typeof item !== "object" || item === null) return false;
	const { name, startsAt, endsAt, description, link } = item as Record<
		string,
		unknown
	>;
	return (
		typeof name === "string" &&
		isTimestamp(startsAt) &&
		isTimestamp(endsAt) &&
		(description === undefined || typeof description === "string") &&
		(link === undefined || typeof link === "string")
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
export function eventDate(value: string) {
	return zurichFormat(value, {
		day: "numeric",
		month: "short",
		year: "numeric",
	});
}
// dry-ignore -- eventDate and eventTime are the two named formats over zurichFormat; only their options differ
export function eventTime(value: string) {
	return zurichFormat(value, {
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
	});
}
