import { describe, expect, it, vi } from "vitest";

import type { StoredMessage } from "../chat.ts";
import { CITED_MAX } from "../contract.ts";
import { mergePayload } from "../pipeline/mergeEvent.ts";

import {
	type EventSite,
	eventLinksIn,
	readSite,
	withoutTrailingSlashes,
} from "./eventSite.ts";
import { luma } from "./luma.ts";
import type { Fetcher } from "./web.ts";

const NOW = Date.UTC(2026, 11, 22, 10);
const LINK = "https://luma.com/sample-event";
const KEY = `event:${LINK}`;
const PICTURE = "https://images.lumacdn.com/cover.jpg";

function message(id: string, text: string, sentAt = NOW): StoredMessage {
	return {
		id,
		sentAt,
		chatId: "chat-1",
		senderHash: "hash-a",
		senderName: "Name a",
		text,
		phoneKey: null,
		preview: null,
		quotedId: null,
		mentions: [],
	};
}

function pageOf(fields: Record<string, unknown>): string {
	const node = {
		"@type": "Event",
		name: "Demo night",
		startDate: "2027-01-07T18:00:00.000+01:00",
		endDate: "2027-01-07T20:30:00.000+01:00",
		description: "Talks and drinks",
		location: {
			"@type": "Place",
			name: "J floor",
			address: {
				"@type": "PostalAddress",
				streetAddress: "Josefstrasse 206",
				addressLocality: "Zürich",
				addressRegion: "Zürich",
				addressCountry: "CH",
			},
		},
		image: [PICTURE, "https://images.lumacdn.com/cover-2.jpg"],
		...fields,
	};
	return `<html><script type="application/ld+json">${JSON.stringify(node)}</script></html>`;
}

const ELSEWHERE = {
	location: {
		"@type": "Place",
		name: "Hall 7",
		address: {
			"@type": "PostalAddress",
			streetAddress: "Bahnhofstrasse 1",
			addressLocality: "Zürich",
			addressRegion: "Zürich",
			addressCountry: "CH",
		},
	},
};
const HIDDEN = {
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
	description: "Drinks",
};

/** A fetcher answering each link's page from `pages`; a link missing from it fails. */
function fetcherFor(pages: Record<string, () => Response>): Fetcher {
	return vi.fn((url: string) => {
		const answer = pages[url];
		return answer
			? Promise.resolve(answer())
			: Promise.resolve(new Response("", { status: 404 }));
	});
}

function page(html: string): () => Response {
	return () =>
		new Response(html, { headers: { "content-type": "text/html" } });
}

/** The reading of the messages by the Luma site, in the shape the tests check. */
async function stepOf(
	messages: StoredMessage[],
	deps: {
		fetcher: Fetcher;
		known: Parameters<typeof readSite>[2]["known"];
		lookup: (ids: string[]) => StoredMessage[];
	}
) {
	const logs: string[] = [];
	const reading = await readSite(luma, messages, {
		...deps,
		now: NOW,
		log: (line) => {
			logs.push(line);
		},
	});
	return {
		settled: reading.settled,
		suggestions: reading.found.map((item) => item.suggestion),
		known: reading.found.flatMap((item) =>
			item.known ? [item.known] : []
		),
		covers: new Map(
			reading.found.flatMap((item) =>
				item.cover
					? [[item.suggestion.sourceKey, item.cover.url] as const]
					: []
			)
		),
		failed: Number(/^(\d+) /.exec(logs[0] ?? "")?.[1] ?? 0),
	};
}

function run(
	messages: StoredMessage[],
	pages: Record<string, () => Response>,
	known: Parameters<typeof stepOf>[1]["known"] = []
) {
	const fetcher = fetcherFor(pages);
	function lookup(ids: string[]): StoredMessage[] {
		return messages.filter((item) => ids.includes(item.id));
	}
	return {
		fetcher,
		result: stepOf(messages, { fetcher, known, lookup }),
	};
}

describe("readSite (Luma)", () => {
	it("settles a message with a readable event page and suggests the event from the page", async () => {
		const { result, fetcher } = run([message("m1", `Come along ${LINK}`)], {
			[LINK]: page(pageOf({})),
		});
		const out = await result;
		expect(out.settled).toEqual(new Set(["m1"]));
		expect(out.failed).toBe(0);
		expect(out.suggestions).toHaveLength(1);
		expect(out.suggestions[0]).toMatchObject({
			kind: "event",
			sourceKey: KEY,
			confidence: 1,
			citedMessages: [{ messageId: "m1" }],
			payload: {
				name: "Demo night",
				date: "2027-01-07",
				startTime: "18:00",
				link: LINK,
				foundOn: "Luma",
			},
		});
		expect(out.covers.get(KEY)).toBe(PICTURE);
		expect(out.known).toEqual([
			expect.objectContaining({
				sourceKey: KEY,
				postedAt: NOW,
				baseKind: "new",
				citedMessageIds: ["m1"],
			}),
		]);
		expect(fetcher).toHaveBeenCalledTimes(1);
	});
	it("uses the link in the preview as well as in the text", async () => {
		const preview = { ...message("m1", "look"), preview: `Link ${LINK}` };
		const out = await run([preview], { [LINK]: page(pageOf({})) }).result;
		expect(out.settled.has("m1")).toBe(true);
	});
	it("emits a local Zürich off-site partner event with place and atJfloorScore 0", async () => {
		const out = await run([message("m1", LINK)], {
			[LINK]: page(pageOf(ELSEWHERE)),
		}).result;
		expect(out.settled.has("m1")).toBe(true);
		expect(out.suggestions).toHaveLength(1);
		expect(out.suggestions[0]?.payload).toMatchObject({
			name: "Demo night",
			place: "Hall 7, Bahnhofstrasse 1, Zürich",
			atJfloorScore: 0,
			foundOn: "Luma",
		});
		expect(out.suggestions[0]?.payload).not.toHaveProperty("placeUnknown");
	});
	it("drops online-only and non-Zürich events", async () => {
		const online = {
			eventAttendanceMode: "https://schema.org/OnlineEventAttendanceMode",
			location: {
				"@type": "VirtualLocation",
				url: "https://example.com",
			},
		};
		const berlin = {
			location: {
				"@type": "Place",
				name: "Factory Berlin",
				address: {
					"@type": "PostalAddress",
					streetAddress: "Rheinsberger Str. 76",
					addressLocality: "Berlin",
					addressCountry: "DE",
				},
			},
		};
		const onlineOut = await run([message("m1", LINK)], {
			[LINK]: page(pageOf(online)),
		}).result;
		expect(onlineOut.settled.has("m1")).toBe(true);
		expect(onlineOut.suggestions).toEqual([]);

		const berlinOut = await run([message("m2", LINK)], {
			[LINK]: page(pageOf(berlin)),
		}).result;
		expect(berlinOut.settled.has("m2")).toBe(true);
		expect(berlinOut.suggestions).toEqual([]);
	});
	it("keeps the place known when the bare link is posted again on a later night", async () => {
		const first = message("m1", `Demo at J floor ${LINK}`);
		const pages = { [LINK]: page(pageOf(HIDDEN)) };
		const night1 = await run([first], pages).result;
		const again = message("m2", LINK, NOW + 1);
		const night2 = await stepOf([again], {
			fetcher: fetcherFor(pages),
			known: night1.known,
			lookup: (ids) => [first].filter((item) => ids.includes(item.id)),
		});
		expect(night2.suggestions[0]?.citedMessages).toHaveLength(2);
		expect(night2.suggestions[0]?.payload).toMatchObject({
			atJfloorScore: 1,
		});
		expect(night2.suggestions[0]?.payload).not.toHaveProperty(
			"placeUnknown"
		);
	});
	it.each([
		{ said: "moved from J floor to Hall 7", place: "Hall 7", check: true },
		{ said: "it is at J floor", place: "J floor", check: false },
	])(
		"follows what a later message settled when the bare link is posted again: $said",
		async ({ said, place, check }) => {
			const first = message("m1", `Demo night ${LINK}`);
			const second = message("m2", `Demo night: ${said}`, NOW + 1);
			const pages = { [LINK]: page(pageOf(HIDDEN)) };
			const night1 = await run([first], pages).result;
			const known = night1.known.map((entry) => ({
				...entry,
				payload: mergePayload(
					entry.payload,
					"new",
					{ place, agreed: true },
					{ eventKind: "change", atJfloorScore: 0.5 }
				),
				citedMessageIds: ["m1", "m2"],
			}));
			const night3 = await stepOf([message("m3", LINK, NOW + 2)], {
				fetcher: fetcherFor(pages),
				known,
				lookup: (ids) =>
					[first, second].filter((item) => ids.includes(item.id)),
			});
			const payload = night3.suggestions[0]?.payload;
			expect(night3.suggestions[0]?.citedMessages).toHaveLength(3);
			expect(payload).toMatchObject({ atJfloorScore: check ? 0.5 : 1 });
			expect(payload).toHaveProperty("name", "Demo night");
			expect(payload && "placeUnknown" in payload).toBe(check);
		}
	);
	it("suggests a hidden event without a mention as a place to check: placeUnknown, score 0.5, in the known events too", async () => {
		const out = await run([message("m1", LINK)], {
			[LINK]: page(pageOf(HIDDEN)),
		}).result;
		expect(out.settled).toEqual(new Set(["m1"]));
		expect(out.suggestions).toHaveLength(1);
		expect(out.suggestions[0]).toMatchObject({
			payload: { placeUnknown: true, atJfloorScore: 0.5 },
		});
		expect(out.known[0]?.payload).toMatchObject({ placeUnknown: true });
	});
	it("suggests an event with no location at all as a place to check", async () => {
		const out = await run([message("m1", LINK)], {
			[LINK]: page(pageOf({ location: undefined })),
		}).result;
		expect(out.suggestions[0]).toMatchObject({
			payload: { placeUnknown: true, atJfloorScore: 0.5 },
		});
	});
	it("reads a link written without a scheme", async () => {
		const out = await run([message("m1", "luma.com/sample-event")], {
			[LINK]: page(pageOf({})),
		}).result;
		expect(out.settled.has("m1")).toBe(true);
		expect(out.suggestions[0]?.sourceKey).toBe(KEY);
	});
	it("posts one suggestion for lu.ma and luma.com links to the same event", async () => {
		const { result, fetcher } = run(
			[message("m1", "lu.ma/sample-event"), message("m2", LINK)],
			{ [LINK]: page(pageOf({})) }
		);
		const out = await result;
		expect(fetcher).toHaveBeenCalledTimes(1);
		expect(out.suggestions).toHaveLength(1);
		expect(out.suggestions[0]).toMatchObject({ payload: { link: LINK } });
	});
	it("cites everyone who posted a hidden event when one of them mentions J floor", async () => {
		const out = await run(
			[
				message("m1", LINK),
				message("m2", `J floor is on ${LINK}`, NOW + 1),
			],
			{ [LINK]: page(pageOf(HIDDEN)) }
		).result;
		expect(
			out.suggestions[0]?.citedMessages.map((cited) => cited.messageId)
		).toEqual(["m1", "m2"]);
	});
	it("suggests a hidden event when the message mentions J floor", async () => {
		const out = await run([message("m1", `J floor is on ${LINK}`)], {
			[LINK]: page(pageOf(HIDDEN)),
		}).result;
		expect(out.suggestions).toHaveLength(1);
		expect(out.settled.has("m1")).toBe(true);
		expect(out.suggestions[0]?.payload).not.toHaveProperty("placeUnknown");
		expect(out.suggestions[0]?.payload).toMatchObject({ atJfloorScore: 1 });
	});
	it("suggests a hidden event when the page's description mentions J floor, without the flag", async () => {
		const out = await run([message("m1", LINK)], {
			[LINK]: page(pageOf({ ...HIDDEN, description: "At J-floor" })),
		}).result;
		expect(out.suggestions).toHaveLength(1);
		expect(out.suggestions[0]?.payload).not.toHaveProperty("placeUnknown");
	});
	it("gives nothing for an event that already ended, and still settles the message", async () => {
		const out = await run([message("m1", LINK)], {
			[LINK]: page(
				pageOf({
					startDate: "2026-12-01T18:00:00.000+01:00",
					endDate: "2026-12-01T20:00:00.000+01:00",
				})
			),
		}).result;
		expect(out.suggestions).toEqual([]);
		expect(out.settled.has("m1")).toBe(true);
	});
	it("counts an unreadable page as failed and leaves the message to the models", async () => {
		const out = await run([message("m1", LINK)], {
			[LINK]: () => new Response("", { status: 500 }),
		}).result;
		expect(out.failed).toBe(1);
		expect(out.settled.size).toBe(0);
		expect(out.suggestions).toEqual([]);
	});
	it("leaves a page without an event (a sign-in page) to the models, and does not count it as failed", async () => {
		const out = await run([message("m1", LINK)], {
			[LINK]: page("<html>sign in to continue</html>"),
		}).result;
		expect(out.failed).toBe(0);
		expect(out.settled.size).toBe(0);
	});
	it("gives each readable event of a message its own suggestion", async () => {
		const other = "https://luma.com/other-event";
		const out = await run(
			[message("m1", `${LINK} and ${other} and https://luma.com/broken`)],
			{
				[LINK]: page(pageOf({})),
				[other]: page(pageOf({ name: "Second night" })),
			}
		).result;
		expect(out.suggestions.map((item) => item.sourceKey)).toEqual([
			KEY,
			`event:${other}`,
		]);
		expect(out.settled.has("m1")).toBe(true);
		expect(out.failed).toBe(1);
	});
	it("merges two messages with the same link into one suggestion", async () => {
		const out = await run(
			[
				message("m1", LINK, NOW - 60_000),
				message("m2", `${LINK}/?ref=2`),
			],
			{ [LINK]: page(pageOf({})) }
		).result;
		expect(out.suggestions).toHaveLength(1);
		expect(
			out.suggestions[0]?.citedMessages.map((cited) => cited.messageId)
		).toEqual(["m1", "m2"]);
	});
	it("keeps the newest cited messages when there are too many", async () => {
		const many = Array.from({ length: CITED_MAX + 2 }, (_, index) =>
			message(`m${index}`, LINK, NOW + index)
		);
		const out = await run(many, { [LINK]: page(pageOf({})) }).result;
		expect(out.suggestions[0]?.citedMessages).toHaveLength(CITED_MAX);
	});
	it("merges the cited messages the known entry already has", async () => {
		const known = [
			{
				sourceKey: KEY,
				postedAt: NOW - 86_400_000,
				confidence: 1,
				baseKind: "new" as const,
				citedMessageIds: ["old"],
				payload: {
					name: "Demo night",
					eventKind: "new" as const,
					dateAgreed: true,
					timeGuessed: false,
					atJfloorScore: 1,
				},
			},
		];
		const out = await run(
			[
				message("old", `${LINK} posted before`, NOW - 86_400_000),
				message("m1", LINK),
			],
			{ [LINK]: page(pageOf({})) },
			known
		).result;
		expect(
			out.suggestions[0]?.citedMessages.map((cited) => cited.messageId)
		).toEqual(["old", "m1"]);
	});
	it("reads at most 20 pages a night", async () => {
		const links = Array.from(
			{ length: 21 },
			(_, index) => `https://luma.com/event-${index}`
		);
		const pages = Object.fromEntries(
			links.map((link) => [link, page(pageOf({}))])
		);
		const { result, fetcher } = run(
			links.map((link, index) => message(`m${index}`, link)),
			pages
		);
		const out = await result;
		expect(fetcher).toHaveBeenCalledTimes(20);
		expect(out.failed).toBe(1);
	});
	it("does not request anything for a message without a Luma link", async () => {
		const { result, fetcher } = run(
			[message("m1", "https://example.com/event and nothing else")],
			{}
		);
		const out = await result;
		expect(fetcher).not.toHaveBeenCalled();
		expect(out.settled.size).toBe(0);
	});
});

/** A made-up second site, to show that the reader is shared and names no site. */
const other: EventSite = {
	name: "Example events",
	pagesOn: ["events.example", "www.events.example"],
	picturesOn: ["pictures.events.example"],
	sameLinkFor: (page) =>
		`https://events.example${withoutTrailingSlashes(page.pathname)}`,
};

function deps(fetcher: Fetcher) {
	return {
		known: [],
		now: NOW,
		lookup: () => [],
		fetcher,
		log: vi.fn(),
	};
}

describe("two event sites share one reader", () => {
	const OTHER_LINK = "https://events.example/talk";
	const bothPages = fetcherFor({
		[LINK]: page(pageOf({})),
		[OTHER_LINK]: page(pageOf({ name: "Second talk" })),
	});

	it("finds the links of each site in one message, and each site reads only its own", async () => {
		const messages = [message("m1", `Luma ${LINK} and ${OTHER_LINK}`)];
		const lumaReading = await readSite(luma, messages, deps(bothPages));
		const otherReading = await readSite(other, messages, deps(bothPages));
		expect(
			lumaReading.found.map((item) => item.suggestion.sourceKey)
		).toEqual([KEY]);
		expect(
			otherReading.found.map((item) => item.suggestion.sourceKey)
		).toEqual(["event:https://events.example/talk"]);
		expect(otherReading.settled).toEqual(new Set(["m1"]));
	});

	it("gives one suggestion for one event under two addresses", async () => {
		const messages = [
			message("m1", "https://www.events.example/talk"),
			message("m2", "events.example/talk/"),
		];
		const reading = await readSite(other, messages, deps(bothPages));
		expect(reading.found).toHaveLength(1);
		expect(reading.found[0]?.suggestion.payload).toMatchObject({
			link: OTHER_LINK,
		});
	});

	it("reads a link written without a scheme on the other site too", () => {
		expect(eventLinksIn("events.example/talk", other)).toEqual([
			OTHER_LINK,
		]);
	});
});

describe("a page that throws while it is read", () => {
	it("is counted as a page that could not be read, and the others still count", async () => {
		const broken = new Response("", {
			headers: { "content-type": "text/html" },
		});
		Object.defineProperty(broken, "body", {
			get() {
				throw new Error("body gone");
			},
		});
		const deepGraph = `<script type="application/ld+json">${'{"@graph":'.repeat(100_000)}{}${"}".repeat(100_000)}</script>`;
		const second = "https://luma.com/second-event";
		const pages: Record<string, Response> = {
			[LINK]: broken,
			[second]: new Response(deepGraph, {
				headers: { "content-type": "text/html" },
			}),
		};
		const fetcher: Fetcher = vi.fn((url: string) =>
			Promise.resolve(pages[url] ?? new Response("", { status: 404 }))
		);
		const messages = [message("a", LINK), message("b", second)];
		const siteDeps = deps(fetcher);
		const reading = await readSite(luma, messages, siteDeps);
		expect(reading.found).toEqual([]);
		expect(siteDeps.log).toHaveBeenCalledWith(
			"1 Luma pages could not be read"
		);
	});
});

describe("eventLinksIn: WhatsApp marks and quotes around a link", () => {
	it.each([
		"*luma.com/abc*",
		"_luma.com/abc_",
		"~luma.com/abc~",
		"`luma.com/abc`",
		"“luma.com/abc”",
		"„luma.com/abc“",
		"«luma.com/abc»",
		"*_~luma.com/abc~_*",
		"*https://luma.com/abc*",
	])("finds the one address in %s", (text) => {
		expect(eventLinksIn(text, luma)).toEqual(["https://luma.com/abc"]);
	});
});
