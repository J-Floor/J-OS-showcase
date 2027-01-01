import { describe, expect, it } from "vitest";

import {
	eventGroups,
	eventState,
	eventTime,
	httpLink,
	parseHouseEvents,
	RECENT_HIGHLIGHTS_MAX,
	toHouseEvent,
	type HouseEvent,
} from "./content.ts";

const now = Date.parse("2026-11-15T12:00:00Z");
const upcomingA: HouseEvent = {
	title: "Later",
	start: "2026-12-10T17:00:00.000Z",
	end: "2026-12-10T19:00:00.000Z",
	description: "",
};
const upcomingB: HouseEvent = {
	title: "Sooner",
	start: "2026-12-03T17:00:00.000Z",
	end: "2026-12-03T19:00:00.000Z",
	description: "",
	registration: "https://example.com/r",
};
const pastA: HouseEvent = {
	title: "Older",
	start: "2026-10-01T17:00:00.000Z",
	end: "2026-10-01T19:00:00.000Z",
	description: "",
};
const pastB: HouseEvent = {
	title: "Newer",
	start: "2026-11-05T17:00:00.000Z",
	end: "2026-11-05T19:00:00.000Z",
	description: "",
};
function reg(link: string) {
	return toHouseEvent({ name: "X", startsAt: 0, endsAt: 1, link })
		.registration;
}
describe("event publishing", () => {
	it("maps an app event to a website event", () => {
		const startsAt = Date.UTC(2026, 11, 3, 17, 30);
		const mapped = toHouseEvent({
			name: "A",
			startsAt,
			endsAt: Date.UTC(2026, 11, 3, 19),
			link: "https://example.com/r",
		});
		expect(mapped).toEqual({
			title: "A",
			start: "2026-12-03T17:30:00.000Z",
			end: "2026-12-03T19:00:00.000Z",
			description: "",
			registration: "https://example.com/r",
		});
		expect(
			toHouseEvent({
				name: "B",
				startsAt,
				endsAt: startsAt,
				description: "Hi",
			}).description
		).toBe("Hi");
	});
	it("keeps only http(s) registration links", () => {
		expect(reg("https://example.com/r")).toBe("https://example.com/r");
		expect(reg("http://example.com/r")).toBe("http://example.com/r");
		expect(reg("javascript:alert(1)")).toBeUndefined();
		expect(reg("data:text/html,hi")).toBeUndefined();
		expect(reg("not a url")).toBeUndefined();
	});
	it("returns the normalised registration link", () => {
		expect(reg("HTTPS://Example.COM")).toBe("https://example.com/");
	});
	it("accepts only an absolute http(s) URL as a link or events source", () => {
		expect(httpLink("https://convex.example.com/website/events")).toBe(
			"https://convex.example.com/website/events"
		);
		expect(httpLink(undefined)).toBeUndefined();
		expect(httpLink("")).toBeUndefined();
		expect(httpLink("/website/events")).toBeUndefined();
		expect(httpLink("ftp://example.com/events")).toBeUndefined();
	});
	it("parses a list of app events and rejects anything else", () => {
		const item = { name: "A", startsAt: 0, endsAt: 1 };
		expect(parseHouseEvents([item])).toEqual([toHouseEvent(item)]);
		expect(parseHouseEvents({ items: [] })).toBeUndefined();
		expect(parseHouseEvents(null)).toBeUndefined();
	});
	it("drops malformed items instead of throwing", () => {
		const good = { name: "Good", startsAt: 0, endsAt: 1 };
		const parsed = parseHouseEvents([
			null,
			"text",
			{ name: "No start", startsAt: Number.NaN, endsAt: 1 },
			{ name: "No end", startsAt: 0, endsAt: Number.POSITIVE_INFINITY },
			{ name: "String start", startsAt: "soon", endsAt: 1 },
			{ name: "Beyond dates", startsAt: 0, endsAt: 1e20 },
			{ startsAt: 0, endsAt: 1 },
			good,
		]);
		expect(parsed?.map((event) => event.title)).toEqual(["Good"]);
	});
	it("sorts upcoming and recent gatherings independently of input order", () => {
		const grouped = eventGroups(
			[upcomingA, pastB, upcomingB, pastA].toReversed(),
			now
		);
		expect(grouped.upcoming.map((item) => item.title)).toEqual([
			"Sooner",
			"Later",
		]);
		expect(grouped.recent.map((item) => item.title)).toEqual([
			"Newer",
			"Older",
		]);
	});
	it("labels events by their end and registration link", () => {
		expect(eventState(pastA, now)).toBe("Past event");
		expect(eventState(upcomingB, now)).toBe("Registration open");
		expect(eventState(upcomingA, now)).toBe("Upcoming");
	});
	it("uses Zurich time across daylight-saving boundaries", () => {
		expect(eventTime("2026-07-01T16:00:00Z")).toBe("18:00");
		expect(eventTime("2026-12-01T16:00:00Z")).toBe("17:00");
	});
});

describe("recent highlights cap", () => {
	it("keeps only the newest past events", () => {
		const extra = 3;
		const past = Array.from(
			{ length: RECENT_HIGHLIGHTS_MAX + extra },
			(_, index) => ({
				title: `Past ${index + 1}`,
				start: new Date(Date.UTC(2026, 0, index + 1, 17)).toISOString(),
				end: new Date(Date.UTC(2026, 0, index + 1, 19)).toISOString(),
				description: "",
			})
		);
		const { recent } = eventGroups(past, now);
		expect(recent).toHaveLength(RECENT_HIGHLIGHTS_MAX);
		expect(recent[0]?.title).toBe(`Past ${RECENT_HIGHLIGHTS_MAX + extra}`);
		expect(recent.at(-1)?.title).toBe(`Past ${extra + 1}`);
	});
});

describe("event location parsing", () => {
	it("preserves trimmed off-site location and drops blank or non-string locations", () => {
		const parsed = parseHouseEvents([
			{
				name: "Partner Mixer",
				startsAt: Date.UTC(2027, 0, 7, 17, 30),
				endsAt: Date.UTC(2027, 0, 7, 20),
				location: "  Impact Hub Zürich  ",
			},
			{
				name: "House Demo",
				startsAt: Date.UTC(2027, 0, 8, 17),
				endsAt: Date.UTC(2027, 0, 8, 19),
				location: "   ",
			},
			{
				name: "Bad Location",
				startsAt: Date.UTC(2027, 0, 9, 17),
				endsAt: Date.UTC(2027, 0, 9, 19),
				location: 123,
			},
		]);
		expect(parsed).toHaveLength(2);
		expect(parsed?.[0]?.location).toBe("Impact Hub Zürich");
		expect(parsed?.[1]?.location).toBeUndefined();
	});
});
