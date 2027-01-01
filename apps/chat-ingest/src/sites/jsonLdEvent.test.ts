import { describe, expect, it } from "vitest";

import { DESCRIPTION_MAX, NAME_FIELD_MAX } from "../contract.ts";
import { placeOf } from "../place.ts";

import { pageEventOf, payloadOf, type PageEvent } from "./jsonLdEvent.ts";

const PICTURES = ["images.lumacdn.com"];

const LINK = "https://luma.com/sample-event";
const JFLOOR_LOCATION = {
	"@type": "Place",
	name: "J floor",
	address: {
		"@type": "PostalAddress",
		streetAddress: "Josefstrasse 206",
		addressLocality: "Zurich",
	},
};

/** A page with one Event node; `overrides` replace its fields. */
function pageOf(
	overrides: Record<string, unknown> = {},
	wrap = (node: object) => node
): string {
	const node = {
		"@context": "https://schema.org",
		"@type": "Event",
		name: "Demo night",
		startDate: "2027-01-07T18:00:00.000+01:00",
		endDate: "2027-01-07T20:30:00.000+01:00",
		description: "Talks and drinks",
		location: JFLOOR_LOCATION,
		image: "https://images.lumacdn.com/cover.jpg",
		eventStatus: "https://schema.org/EventScheduled",
		...overrides,
	};
	return `<html><script type="application/ld+json">${JSON.stringify(wrap(node))}</script></html>`;
}

function eventOf(overrides: Record<string, unknown> = {}): PageEvent {
	const event = pageEventOf(pageOf(overrides), PICTURES);
	if (!event) throw new Error("the sample page was not read as an event");
	return event;
}

describe("pageEventOf", () => {
	it("reads the name, the times, the description, the place and the cover", () => {
		expect(eventOf()).toEqual({
			name: "Demo night",
			startsAt: Date.parse("2027-01-07T18:00:00+01:00"),
			endsAt: Date.parse("2027-01-07T20:30:00+01:00"),
			description: "Talks and drinks",
			venue: "J floor",
			street: "Josefstrasse 206",
			city: "Zurich",
			image: "https://images.lumacdn.com/cover.jpg",
			cancelled: false,
		});
	});
	it("reads an Event inside @graph and an image given as a list", () => {
		const page = pageOf(
			{ image: ["https://images.lumacdn.com/a.jpg"] },
			(node) => ({ "@graph": [{ "@type": "WebPage" }, node] })
		);
		expect(pageEventOf(page, PICTURES)?.image).toBe(
			"https://images.lumacdn.com/a.jpg"
		);
	});
	it("takes no cover from another host", () => {
		expect(
			eventOf({ image: "https://example.com/a.jpg" }).image
		).toBeUndefined();
	});
	it("is null without an Event node", () => {
		expect(
			pageEventOf(pageOf({ "@type": "WebPage" }), PICTURES)
		).toBeNull();
	});
	it("is null when the start has no offset, since the time would depend on the server", () => {
		expect(
			pageEventOf(pageOf({ startDate: "2027-01-07T18:00:00" }), PICTURES)
		).toBeNull();
	});
	it("is null when the start is not a date", () => {
		expect(
			pageEventOf(
				pageOf({ startDate: "2027-13-45T18:00:00+01:00" }),
				PICTURES
			)
		).toBeNull();
	});
	it("is null when the name is not text or is blank", () => {
		expect(pageEventOf(pageOf({ name: 42 }), PICTURES)).toBeNull();
		expect(pageEventOf(pageOf({ name: "   " }), PICTURES)).toBeNull();
	});
	it("caps the name and the description", () => {
		const event = eventOf({
			name: "n".repeat(NAME_FIELD_MAX + 10),
			description: "d".repeat(DESCRIPTION_MAX + 10),
		});
		expect(event.name).toHaveLength(NAME_FIELD_MAX);
		expect(event.description).toHaveLength(DESCRIPTION_MAX);
	});
	it("ignores a location that is not an object", () => {
		const event = eventOf({ location: "J floor" });
		expect([event.venue, event.street, event.city]).toEqual([
			undefined,
			undefined,
			undefined,
		]);
	});
});

describe("placeOf", () => {
	it("is here when our street is the address, whatever the venue", () => {
		expect(
			placeOf({
				...eventOf(),
				venue: "Some bar",
				street: "Josefstrasse 206",
			})
		).toBe("here");
	});
	it("is elsewhere with a street address", () => {
		expect(
			placeOf({
				...eventOf(),
				venue: undefined,
				street: "Bahnhofstrasse 1",
				city: "Zurich",
			})
		).toBe("elsewhere");
	});
	it("is elsewhere with a venue name that is more than the city", () => {
		expect(
			placeOf({
				...eventOf(),
				venue: "Hall 7",
				street: undefined,
				city: "Zurich",
			})
		).toBe("elsewhere");
	});
	it("is hidden when the venue name is only the city", () => {
		expect(
			placeOf({
				...eventOf(),
				venue: "Zurich",
				street: undefined,
				city: "zurich",
			})
		).toBe("hidden");
	});
	it("is hidden when the venue is the city, its region and its country", () => {
		const zurich = eventOf({
			location: {
				"@type": "Place",
				name: "Zürich, Switzerland",
				address: {
					"@type": "PostalAddress",
					addressLocality: "Zürich",
					addressRegion: "Zürich",
					addressCountry: "CH",
				},
			},
		});
		expect(placeOf(zurich)).toBe("hidden");
	});
	it("is hidden when the street is only the city", () => {
		expect(
			placeOf({
				...eventOf(),
				venue: undefined,
				street: "Zürich",
				city: "Zürich",
			})
		).toBe("hidden");
	});
	it("is elsewhere when the hidden address is in another city", () => {
		const bern = {
			venue: "Bern, Switzerland",
			city: "Bern",
			country: "CH",
		};
		expect(placeOf(bern)).toBe("elsewhere");
	});
	it.each([
		{ eventAttendanceMode: "https://schema.org/OnlineEventAttendanceMode" },
		{
			location: {
				"@type": "VirtualLocation",
				url: "https://example.com",
			},
		},
	])("is elsewhere when the event is online: %j", (online) => {
		expect(placeOf(eventOf({ location: undefined, ...online }))).toBe(
			"elsewhere"
		);
	});
	it("is hidden for a mixed event that hides its address", () => {
		const mixed = eventOf({
			eventAttendanceMode: "https://schema.org/MixedEventAttendanceMode",
			location: {
				name: "Zurigo, Svizzera",
				address: { addressLocality: "Zurigo", addressCountry: "CH" },
			},
		});
		expect(placeOf(mixed)).toBe("hidden");
	});
	it("is hidden without a location", () => {
		expect(
			placeOf({
				...eventOf(),
				venue: undefined,
				street: undefined,
				city: undefined,
			})
		).toBe("hidden");
	});
});

/** The payload of the Luma event the page describes, with fields overridden. */
function payload(overrides: Record<string, unknown> = {}) {
	return payloadOf(eventOf(overrides), LINK, "Luma");
}

describe("payloadOf", () => {
	it("takes the day and the times in Europe/Zurich, whatever the offset", () => {
		expect(payload()).toMatchObject({
			date: "2027-01-07",
			startTime: "18:00",
			endTime: "20:30",
		});
		expect(
			payload({
				startDate: "2027-07-07T18:00:00.000+02:00",
				endDate: "2027-07-07T19:00:00.000+02:00",
			})
		).toMatchObject({
			date: "2027-07-07",
			startTime: "18:00",
			endTime: "19:00",
		});
		expect(
			payload({
				startDate: "2027-01-07T23:30:00.000Z",
				endDate: "2027-01-07T23:45:00.000Z",
			})
		).toMatchObject({
			date: "2027-01-08",
			startTime: "00:30",
			endTime: "00:45",
		});
	});
	it.each([
		["the same day", "2027-01-07T20:30:00.000+01:00", undefined],
		[
			"the next day before noon",
			"2027-01-08T11:59:00.000+01:00",
			undefined,
		],
		["the next day at noon", "2027-01-08T12:00:00.000+01:00", "2027-01-08"],
		["the next day at 02:00", "2027-01-08T02:00:00.000+01:00", undefined],
		["two days later", "2027-01-09T10:00:00.000+01:00", "2027-01-09"],
	])(
		"sets endDate for an end on %s only when it is past the night after",
		(_, endDate, expected) => {
			expect(payload({ endDate }).endDate).toBe(expected);
		}
	);
	it("leaves the end out when the page gives none", () => {
		const { endTime, endDate, ...rest } = payload({ endDate: undefined });
		expect(endTime).toBeUndefined();
		expect(endDate).toBeUndefined();
		expect(rest).toMatchObject({ date: "2027-01-07", startTime: "18:00" });
	});
	it("marks a place to check with placeUnknown and score 0.5", () => {
		expect(
			payloadOf(eventOf(), LINK, "Luma", { standing: "unknown" })
		).toMatchObject({
			placeUnknown: true,
			atJfloorScore: 0.5,
		});
	});
	it("leaves the flag and place out and scores 1 for a place that is ours", () => {
		const result = payloadOf(eventOf(), LINK, "Luma", { standing: "ours" });
		expect(result).not.toHaveProperty("placeUnknown");
		expect(result).not.toHaveProperty("place");
		expect(result.atJfloorScore).toBe(1);
	});
	it("sets the fields of a Luma event: it is agreed and its time is not guessed", () => {
		expect(payload()).toMatchObject({
			name: "Demo night",
			description: "Talks and drinks",
			link: LINK,
			foundOn: "Luma",
			dateAgreed: true,
			timeGuessed: false,
			atJfloorScore: 1,
			eventKind: "new",
		});
	});
	it("marks a cancelled event as a cancel", () => {
		expect(
			payload({ eventStatus: "https://schema.org/EventCancelled" })
		).toMatchObject({ eventKind: "cancel" });
	});
	it("sets the place from the venue, then the street, then the city for partner events", () => {
		const result = payloadOf(
			eventOf({
				location: {
					"@type": "Place",
					name: "Impact Hub",
					address: {
						"@type": "PostalAddress",
						streetAddress: "Viaduktstrasse 93",
						addressLocality: "Zürich",
					},
				},
			}),
			LINK,
			"Luma",
			{ standing: "partner" }
		);
		expect(result).toHaveProperty(
			"place",
			"Impact Hub, Viaduktstrasse 93, Zürich"
		);
		expect(result.atJfloorScore).toBe(0);
		expect(result).not.toHaveProperty("placeUnknown");
	});
});

/** A place with the given venue and street; the city, region, postcode and country are the Zurich address. */
function placeAt(
	street: string | undefined,
	venue?: string
): ReturnType<typeof placeOf> {
	return placeOf({
		...eventOf(),
		venue,
		street,
		city: "Zürich",
		region: "Zürich",
		postalCode: "8005",
		country: "CH",
	});
}

describe("placeOf: our place", () => {
	it.each([
		"Josefstrasse 206",
		"Josefstraße 206",
		"Josefstr. 206",
		"Josefstr 206",
		"Josefstrasse 206a",
		"Josefstrasse  206",
		"Josefstrasse\u00a0206",
		"JOSEFSTRASSE 206",
	])("is here for the street %s", (street) => {
		expect(placeAt(street)).toBe("here");
	});
	it.each([
		"J floor",
		"J  floor",
		"J\u00a0floor",
		"J-floor",
		"Jfloor",
		"j-FLOOR",
	])("is here for the venue %s", (venue) => {
		expect(placeAt(undefined, venue)).toBe("here");
	});
	it.each([
		"Josefstrasse 20",
		"Josefstrasse 2060",
		"Zürich HB",
		"Kraftwerk, Zürich",
	])("is elsewhere for %s, not our place", (street) => {
		expect(placeAt(street)).toBe("elsewhere");
	});
});

describe("placeOf: a place that is only the city, region, postcode or country", () => {
	it.each([
		{ venue: "8005 Zürich, Switzerland", city: "Zürich" },
		{ venue: "Zürich, Switzerland" },
		{ venue: "Zürich, Switzerland", city: "8005 Zürich" },
		{ venue: "Zürich, Switzerland", city: "Zürich, Switzerland" },
		{ venue: "CH-8005 Zürich", city: "CH-8005 Zürich" },
		{ venue: "Zürich, ZH", city: "8005" },
		{ venue: "Kreis 5, Zürich", city: "Kreis 5, Zürich" },
	])("is hidden when the page leaves fields out: %j", (fields) => {
		expect(placeOf(fields)).toBe("hidden");
	});
	it.each(["3011", "Winterthur, Zürich", "CH-3011 Bern"])(
		"is elsewhere for the city %s",
		(city) => {
			expect(placeOf({ city })).toBe("elsewhere");
		}
	);
	it.each([
		"Zürich, Schweiz",
		"Zurich, Suisse",
		"Zürich, Svizzera",
		"8005 Zürich, Switzerland",
		"Zürich 8005, Switzerland",
		"Zürich, CH",
		"Zürich, Switzerland",
		"8005",
		"Zürich, Zürich, Schweiz",
	])("is hidden for %s", (street) => {
		expect(placeAt(street)).toBe("hidden");
	});
});
