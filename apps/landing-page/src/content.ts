import { parseUrl } from "@j-os/result";

export const metrics = [
	{ value: 150, prefix: "", suffix: "+", label: "founders" },
	{ value: 60, prefix: "", suffix: "+", label: "companies" },
	{ value: 80, prefix: "$", suffix: "M+", label: "raised" },
	{ value: 30, prefix: "", suffix: "+", label: "events" },
];
/** The story told by the photo block. Swap `photo` for new files freely. */
const photos = {
	community: {
		src: "/assets/community/community.webp",
		alt: "A packed room of founders and builders posing together for a community portrait",
		width: 3840,
		height: 2768,
	},
	renovation: {
		src: "/assets/community/renovation.webp",
		alt: "The crew celebrating in the empty floor after painting it together",
		width: 1600,
		height: 1067,
	},
	event: {
		src: "/assets/community/event.webp",
		alt: "A full room listening to a talk beside the J on the wall",
		width: 1920,
		height: 1446,
	},
	desks: {
		src: "/assets/community/desks.webp",
		alt: "A bright room full of people building at shared desks",
		width: 1920,
		height: 1446,
	},
	loungeMotion: {
		src: "/assets/community/lounge-motion.webp",
		alt: "Black-and-white view of the lounge with people walking past the J wall mark",
		width: 1086,
		height: 1448,
	},
	team: {
		src: "/assets/community/team.webp",
		alt: "Teammates working together on laptops, one laughing",
		width: 1600,
		height: 1205,
	},
	robot: {
		src: "/assets/community/robot.webp",
		alt: "A robot arm built from white parts on a desk, sorting toy bricks",
		width: 1600,
		height: 1205,
	},
	hackathon: {
		src: "/assets/community/hackathon.webp",
		alt: "A team huddled around a table at a hackathon",
		width: 1600,
		height: 1205,
	},
	sofas: {
		src: "/assets/community/sofas.webp",
		alt: "People relaxing on the sofas in the lounge",
		width: 1600,
		height: 1205,
	},
	table: {
		src: "/assets/community/table.webp",
		alt: "People talking over laptops around a shared table",
		width: 1920,
		height: 1446,
	},
};
/** The backdrop of the map chapter: the space itself, people in motion. */
export const mapPhoto = { ...photos.loungeMotion, position: "50% 60%" };
/** The pictures around the map card, in slot order: top left, bottom left, top right, bottom right. */
export const chapterPhotos = [
	{ ...photos.team, position: "40% 50%" },
	{ ...photos.robot, position: "45% 50%" },
	{ ...photos.hackathon, position: "50% 60%" },
	{ ...photos.sofas, position: "60% 55%" },
];
/** Scene 0 is "the people": it opens the story, the rest follow in order. */
export const storyScenes = [
	{
		headline: "This is us.",
		line: "Builders. Founders. Serial entrepreneurs. Researchers. Big-tech dropouts.\nDifferent life stories. All in the same room.",
		photo: { ...photos.community, position: "50% 72%" },
	},
	{
		headline: "No batches.",
		line: "Join when you are ready, not when a cohort starts.",
		photo: { ...photos.table, position: "50% 60%" },
	},
	{
		headline: "No programs.",
		line: "Nothing to graduate from. Build your own way.",
		photo: { ...photos.renovation, position: "40% 50%" },
	},
	{
		headline: "Every path in.",
		line: "Research, product, sales, art, a first job or a third company.",
		photo: { ...photos.desks, position: "50% 50%" },
	},
	{
		headline: "Built around each other.",
		line: "Events that put the people in the room in touch.",
		photo: { ...photos.event, position: "0% 50%" },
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
export function eventDay(value: string) {
	return zurichFormat(value, { day: "numeric" });
}
export function eventMonth(value: string) {
	return zurichFormat(value, { month: "short" });
}
// dry-ignore -- eventDate and eventTime are the two named formats over zurichFormat; only their options differ
export function eventTime(value: string) {
	return zurichFormat(value, {
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
	});
}
