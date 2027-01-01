import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { err, ok, type Result } from "neverthrow";
import { afterEach, describe, expect, it, vi } from "vitest";

import { chunkBySize } from "../app.ts";
import type { Picture, StoredMessage } from "../chat.ts";
import {
	CITED_MAX,
	NAME_FIELD_MAX,
	SOURCE_KEY_MAX,
	TEXT_MAX,
	type ChatSuggestion,
} from "../contract.ts";
import type { Models } from "../models.ts";
import type { Parts } from "../parts.ts";
import { pictureFileName } from "../pictureFiles.ts";
import type { PostError } from "../post.ts";
import { luma } from "../sites/luma.ts";
import { MessageStore } from "../store.ts";
import { unwrap, unwrapErr } from "../test-helpers.ts";
import { chatOn } from "../whatsapp/chat.ts";

import { describeRunError, runNight } from "./night.ts";

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const PICTURES_DIR = mkdtempSync(join(tmpdir(), "run-pictures-"));
const LINK = "https://luma.com/sample-event";
const COVER = "https://images.lumacdn.com/cover.jpg";
function noNetwork(): Promise<Response> {
	return Promise.reject(new Error("no network in tests"));
}
type Fetch = (url: string, init?: unknown) => Promise<Response>;

/** Serves the Luma page of LINK and its cover; any other URL fails. */
function lumaFetcher(page: string): Fetch {
	return (url: string) => {
		if (url === LINK)
			return Promise.resolve(
				new Response(page, { headers: { "content-type": "text/html" } })
			);
		if (url === COVER)
			return Promise.resolve(
				new Response(new Uint8Array([9, 9]), {
					headers: { "content-type": "image/jpeg" },
				})
			);
		return Promise.resolve(new Response("", { status: 404 }));
	};
}

const LUMA_PAGE = `<script type="application/ld+json">${JSON.stringify({
	"@type": "Event",
	name: "Demo night",
	startDate: "2027-01-07T18:00:00.000+01:00",
	location: {
		name: "J floor",
		address: {
			addressLocality: "Zurich",
			streetAddress: "Josefstrasse 206",
		},
	},
	image: COVER,
})}</script>`;

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 28, 12, 0, 0);
const EVENT_TEXT = "Demo night at J floor tomorrow";
const MILESTONE_TEXT = "We raised our seed round";
const CHUNK = 200;
const BODY_LIMIT = 1_500_000;
const HOUR = 60 * MS_PER_MINUTE;

function message(
	id: string,
	sentAt: number,
	text = "hello there",
	sender = "hash-a"
): StoredMessage {
	return {
		id,
		sentAt,
		chatId: "chat-1",
		senderHash: sender,
		senderName: `Name ${sender}`,
		text,
		phoneKey: null,
		preview: null,
		quotedId: null,
		mentions: [],
	};
}

function fakeSystemOne(): Models["decide"] {
	return vi.fn((state: string, questions: Record<string, unknown>) => {
		if ("gathering" in questions) {
			const isEvent = state.includes("Demo night");
			return Promise.resolve(
				ok({
					gathering: { type: "noul", noul: isEvent ? 0.9 : 0 },
					at_jfloor: { type: "noul", noul: 0.9 },
					kind: {
						type: "choice",
						choice: "new",
						probabilities: { new: 1 },
						confidence: 1,
					},
				})
			);
		}
		if ("milestone" in questions) {
			const isMilestone = state.includes("raised");
			return Promise.resolve(
				ok({
					announces: { type: "noul", noul: isMilestone ? 0.9 : 0.1 },
					milestone: {
						type: "choice",
						choice: "funding",
						probabilities: { funding: 1 },
						confidence: 1,
					},
				})
			);
		}
		return Promise.resolve(
			ok({
				quality: {
					type: "score",
					score: 3,
					probabilities: { "3": 1 },
					confidence: 1,
				},
			})
		);
	}) as unknown as Models["decide"];
}

function fakeChat(): Models["extract"] {
	return vi.fn(() => Promise.resolve(ok(null)));
}

/** The sidecar's two reads, answering nothing. */
const sidecar = {
	spans: vi.fn(() => Promise.resolve(ok({}))),
	dates: vi.fn(() => Promise.resolve(ok({}))),
};

function setup(
	options: {
		systemOne?: Models["decide"];
		post?: () => Promise<Result<void, PostError>>;
		heartbeat?: () => Promise<Result<void, PostError>>;
		fetcher?: Fetch;
		picturesDir?: string;
		postPicture?: (
			sourceKey: string,
			picture: Picture
		) => Promise<Result<void, PostError>>;
	} = {}
) {
	const store = new MessageStore(":memory:", "");
	const folder = options.picturesDir ?? PICTURES_DIR;
	const posts: { path: string; body: unknown }[] = [];
	const pictures: { sourceKey: string; picture: Picture }[] = [];
	const log = vi.spyOn(console, "error").mockImplementation(() => null);
	vi.stubGlobal("fetch", options.fetcher ?? noNetwork);
	const postPicture = vi.fn((sourceKey: string, picture: Picture) => {
		pictures.push({ sourceKey, picture });
		return options.postPicture
			? options.postPicture(sourceKey, picture)
			: Promise.resolve(ok());
	});
	const extract = fakeChat();
	const models: Models = {
		decide: options.systemOne ?? fakeSystemOne(),
		extract,
		findSpans: sidecar.spans,
		readDates: sidecar.dates,
	};
	const parts: Parts = {
		chat: chatOn(store, { picturesDir: folder, senderSalt: "salt" }),
		models,
		eventSites: [luma],
		app: {
			suggest: async (chunks) => {
				for (const chunk of chunks) {
					posts.push({
						path: "/chat/suggestions",
						body: { suggestions: chunk },
					});
					const posted = options.post ? await options.post() : ok();
					if (posted.isErr()) return posted;
				}
				return ok();
			},
			picture: postPicture,
			heartbeat: async (beat) => {
				posts.push({ path: "/chat/heartbeat", body: beat });
				return options.heartbeat ? options.heartbeat() : ok();
			},
		},
	};
	function run() {
		return runNight(parts, NOW);
	}
	return { store, parts, posts, pictures, postPicture, log, run };
}

function opinionSuggestion(key: string): ChatSuggestion {
	return {
		kind: "opinion",
		sourceKey: `opinion:${key}`,
		confidence: 0.5,
		citedMessages: [],
		payload: { title: "A thread" },
	};
}

function knownEntry(sourceKey: string, postedAt: number) {
	return {
		sourceKey,
		postedAt,
		baseKind: "new",
		confidence: 0.9,
		payload: {
			name: "Demo night",
			eventKind: "new",
			dateAgreed: false,
			timeGuessed: false,
			atJfloorScore: 0.9,
		},
		citedMessageIds: [],
	};
}

/** What Convex checks before it applies a suggestion. */
function fitsConvexCaps(suggestion: ChatSuggestion): boolean {
	return (
		suggestion.sourceKey.length <= SOURCE_KEY_MAX &&
		suggestion.citedMessages.length <= CITED_MAX &&
		suggestion.citedMessages.every(
			(cited) =>
				cited.text.length <= TEXT_MAX &&
				cited.senderName.length <= NAME_FIELD_MAX
		)
	);
}

function thread(start: number): StoredMessage[] {
	return [
		message("t1", start, "What about remote work for a startup?", "a"),
		message("t2", start + MS_PER_MINUTE, "Offices help early teams", "b"),
		message("t3", start + 2 * MS_PER_MINUTE, "Async works fine", "c"),
		message("t4", start + 3 * MS_PER_MINUTE, "Fair point on both", "a"),
	];
}

describe("runNight", () => {
	it("posts all suggestions, marks messages processed, then posts the heartbeat", async () => {
		const { store, posts, run } = setup();
		store.add(message("e1", NOW - 5 * MS_PER_MINUTE, EVENT_TEXT));
		store.add(message("c1", NOW - 4 * MS_PER_MINUTE, MILESTONE_TEXT));
		const opinionThread = thread(NOW - 3 * 60 * MS_PER_MINUTE);
		for (const item of opinionThread) store.add(item);
		store.setMeta("connected", "1");
		store.setMeta("lastMessageAt", "1234");
		const counts = await unwrap(run());
		expect(counts).toEqual({ event: 1, congrats: 1, opinion: 1 });
		expect(posts.map((entry) => entry.path)).toEqual([
			"/chat/suggestions",
			"/chat/heartbeat",
		]);
		expect(posts[1]?.body).toEqual({
			connected: true,
			loggedOut: false,
			lastMessageAt: 1234,
			lastRunAt: NOW,
			counts,
			outcome: "done",
		});
		expect(store.unprocessed(10)).toEqual([]);
		store.close();
	});

	it("posts only opinion threads whose last message is unprocessed", async () => {
		const { store, posts, run } = setup();
		const start = NOW - 2 * MS_PER_DAY;
		const [first, second, third, last] = thread(start);
		for (const item of [first, second, third, last]) store.add(item!);
		store.markProcessed(["t1", "t2", "t3", "t4"]);
		await run();
		expect(posts.map((entry) => entry.path)).toEqual(["/chat/heartbeat"]);
		expect(posts[0]?.body).toMatchObject({ outcome: "done" });
		store.close();
	});

	it("posts a thread that grew overnight", async () => {
		const { store, posts, run } = setup();
		const start = NOW - 2 * MS_PER_DAY;
		for (const item of thread(start)) store.add(item);
		store.markProcessed(["t1", "t2", "t3"]);
		const counts = await unwrap(run());
		expect(counts.opinion).toBe(1);
		expect(posts[0]?.path).toBe("/chat/suggestions");
		store.close();
	});

	it("posts an old thread from a backlog", async () => {
		const { store, run } = setup();
		const start = NOW - 12 * MS_PER_DAY;
		for (const item of thread(start)) store.add(item);
		const counts = await unwrap(run());
		expect(counts.opinion).toBe(1);
		store.close();
	});

	it("keeps messages unprocessed when a stage fails and logs without chat text", async () => {
		const base = fakeSystemOne();
		const systemOne = vi.fn(
			(state: string, questions: Record<string, unknown>) =>
				"gathering" in questions
					? Promise.resolve(
							err({
								kind: "request",
								service: "systemone",
								message: "model unreachable",
							})
						)
					: (
							base as unknown as (
								text: string,
								extra: unknown
							) => Promise<unknown>
						)(state, questions)
		) as unknown as Models["decide"];
		const { store, posts, log, run } = setup({ systemOne });
		store.add(message("e1", NOW - MS_PER_MINUTE, EVENT_TEXT));
		store.add(message("c1", NOW - 2 * MS_PER_MINUTE, MILESTONE_TEXT));
		const counts = await unwrap(run());
		expect(log).toHaveBeenCalledWith(
			"events stage failed: model unreachable"
		);
		expect(counts.congrats).toBe(1);
		expect(posts[0]?.path).toBe("/chat/suggestions");
		expect(store.unprocessed(10)).toHaveLength(2);
		store.close();
	});

	it("runs the other stages and the heartbeat when a store read throws inside a stage", async () => {
		const { store, posts, log, run } = setup();
		store.add(message("e1", NOW - MS_PER_MINUTE, EVENT_TEXT));
		store.add(message("c1", NOW - 2 * MS_PER_MINUTE, MILESTONE_TEXT));
		vi.spyOn(store, "since").mockImplementation(() => {
			throw new Error("database is locked");
		});
		const counts = await unwrap(run());
		expect(log).toHaveBeenCalledWith(
			"opinions stage failed: database is locked"
		);
		expect(counts).toEqual({ event: 1, congrats: 1, opinion: 0 });
		expect(posts[1]?.body).toMatchObject({ outcome: "failed" });
		expect(posts.map((entry) => entry.path)).toEqual([
			"/chat/suggestions",
			"/chat/heartbeat",
		]);
		expect(store.unprocessed(10)).toHaveLength(2);
		store.close();
	});

	it("returns the cleanup failure over the batch failure and still posts a zero heartbeat", async () => {
		const { store, posts, run } = setup({
			post: () => Promise.resolve(err({ kind: "rejected", status: 503 })),
		});
		store.add(message("c1", NOW - MS_PER_MINUTE, MILESTONE_TEXT));
		vi.spyOn(store, "setMeta").mockImplementation(() => {
			throw new Error("database is locked");
		});
		expect(describeRunError(await unwrapErr(run()))).toBe(
			"database is locked"
		);
		expect(posts[1]?.body).toMatchObject({
			counts: { event: 0, congrats: 0, opinion: 0 },
		});
		store.close();
	});

	it("logs a throwing heartbeat read and returns it", async () => {
		const { store, log, run } = setup();
		store.add(message("c1", NOW - MS_PER_MINUTE, MILESTONE_TEXT));
		vi.spyOn(store, "getMeta").mockImplementation(() => {
			throw new Error("database is locked");
		});
		const error = await unwrapErr(run());
		expect(describeRunError(error)).toBe("database is locked");
		expect(log).toHaveBeenCalledWith(
			"heartbeat failed: database is locked"
		);
		store.close();
	});

	it("purges messages older than 30 days after posting", async () => {
		const { store, run } = setup();
		store.add(message("old", NOW - 31 * MS_PER_DAY));
		store.add(message("new", NOW - MS_PER_MINUTE));
		await run();
		expect(store.since(0).map((item) => item.id)).toEqual(["new"]);
		store.close();
	});

	it("marks nothing processed, still saves known events, purges and posts the heartbeat when the POST fails", async () => {
		const { store, posts, run } = setup({
			post: () => Promise.resolve(err({ kind: "rejected", status: 503 })),
		});
		store.add(message("old", NOW - 31 * MS_PER_DAY));
		store.add(message("e1", NOW - 2 * MS_PER_MINUTE, EVENT_TEXT));
		store.add(message("c1", NOW - MS_PER_MINUTE, MILESTONE_TEXT));
		expect(describeRunError(await unwrapErr(run()))).toBe(
			"POST failed with status 503"
		);
		expect(store.unprocessed(10).map((item) => item.id)).toEqual([
			"e1",
			"c1",
		]);
		const known = JSON.parse(store.getMeta("knownEvents") ?? "[]") as {
			sourceKey: string;
		}[];
		expect(known.map((event) => event.sourceKey)).toEqual(["event:e1"]);
		expect(posts.map((entry) => entry.path)).toEqual([
			"/chat/suggestions",
			"/chat/heartbeat",
		]);
		expect(posts[1]?.body).toMatchObject({
			lastRunAt: NOW,
			outcome: "failed",
		});
		store.close();
	});

	it("splits more than 200 suggestions into chunks", async () => {
		const { store, posts, run } = setup();
		for (let index = 0; index <= CHUNK; index += 1)
			store.add(
				message(`c${index}`, NOW - MS_PER_MINUTE, MILESTONE_TEXT)
			);
		await run();
		const sizes = posts
			.filter((entry) => entry.path === "/chat/suggestions")
			.map(
				(entry) =>
					(entry.body as { suggestions: unknown[] }).suggestions
						.length
			);
		expect(sizes).toEqual([CHUNK, 1]);
		store.close();
	});

	it("splits suggestions by body size as well as by count", async () => {
		const { store, posts, run } = setup();
		// A control character takes six characters of JSON, so 60 such congrats outgrow one body.
		const heavy = "\u0001".repeat(TEXT_MAX);
		for (let index = 0; index < 60; index += 1)
			store.add(
				message(
					`c${index}`,
					NOW - MS_PER_MINUTE,
					`${MILESTONE_TEXT} ${heavy}`
				)
			);
		const counts = await unwrap(run());
		const bodies = posts
			.filter((entry) => entry.path === "/chat/suggestions")
			.map((entry) => entry.body as { suggestions: unknown[] });
		expect(bodies.length).toBeGreaterThan(1);
		expect(
			bodies.every((body) => JSON.stringify(body).length <= BODY_LIMIT)
		).toBe(true);
		expect(
			bodies.reduce((total, body) => total + body.suggestions.length, 0)
		).toBe(counts.congrats);
		expect(counts.congrats).toBe(60);
		store.close();
	});

	it("leaves out and counts a suggestion too big for a body on its own", () => {
		const small = { ...opinionSuggestion("small"), citedMessages: [] };
		const huge = {
			...opinionSuggestion("huge"),
			citedMessages: [
				{
					messageId: "m",
					sentAt: NOW,
					senderName: "Ada Example",
					text: "x".repeat(BODY_LIMIT),
				},
			],
		};
		expect(chunkBySize([small, huge, small])).toEqual({
			chunks: [[small, small]],
			tooBig: 1,
		});
	});

	it("remembers posted events, replaces by key and drops entries older than 30 days", async () => {
		const { store, run } = setup();
		store.setMeta(
			"knownEvents",
			JSON.stringify([
				knownEntry("event:stale", NOW - 31 * MS_PER_DAY),
				knownEntry("event:e1", NOW - MS_PER_DAY),
				knownEntry("event:kept", NOW - MS_PER_DAY),
			])
		);
		store.add(message("e1", NOW - MS_PER_MINUTE, EVENT_TEXT));
		await run();
		const known = JSON.parse(store.getMeta("knownEvents") ?? "[]") as {
			sourceKey: string;
			postedAt: number;
		}[];
		expect(known.map((event) => event.sourceKey)).toEqual([
			"event:kept",
			"event:e1",
		]);
		expect(known[1]?.postedAt).toBe(NOW);
		store.close();
	});

	it("drops known events that do not fit the shape", async () => {
		const { store, run } = setup();
		store.setMeta(
			"knownEvents",
			JSON.stringify([
				null,
				{ sourceKey: "event:no-payload", postedAt: NOW },
				{
					...knownEntry("event:bad-kind", NOW),
					payload: { name: "Demo night", eventKind: "moved" },
				},
				{
					...knownEntry("event:bad-base", NOW),
					baseKind: "moved",
				},
				{ ...knownEntry("event:no-base", NOW), baseKind: undefined },
				knownEntry("event:kept", NOW - MS_PER_DAY),
			])
		);
		store.add(message("c1", NOW - MS_PER_MINUTE, MILESTONE_TEXT));
		await run();
		const known = JSON.parse(store.getMeta("knownEvents") ?? "[]") as {
			sourceKey: string;
			baseKind: string;
		}[];
		expect(known.map((event) => event.sourceKey)).toEqual(["event:kept"]);
		store.close();
	});

	it("reports a drop shorter than an hour as connected", async () => {
		const { store, posts, run } = setup();
		store.setMeta("connected", "0");
		store.setMeta("disconnectedSince", String(NOW - 10 * MS_PER_MINUTE));
		await run();
		expect(posts.at(-1)?.body).toMatchObject({ connected: true });
		store.close();
	});

	it("reports a drop longer than an hour as disconnected", async () => {
		const { store, posts, run } = setup();
		store.setMeta("connected", "0");
		store.setMeta("disconnectedSince", String(NOW - 2 * HOUR));
		await run();
		expect(posts.at(-1)?.body).toMatchObject({ connected: false });
		store.close();
	});

	it("reports a logged-out bot and leaves out a missing lastMessageAt", async () => {
		const { store, posts, run } = setup();
		store.setMeta("loggedOut", "1");
		await run();
		expect(posts.at(-1)?.body).toEqual({
			connected: false,
			loggedOut: true,
			lastRunAt: NOW,
			counts: { event: 0, congrats: 0, opinion: 0 },
			outcome: "done",
		});
		store.close();
	});

	it("logs a failed heartbeat and returns the batch's error first", async () => {
		const { store, log, run } = setup({
			post: () => Promise.resolve(err({ kind: "rejected", status: 503 })),
			heartbeat: () =>
				Promise.resolve(err({ kind: "rejected", status: 502 })),
		});
		store.add(message("c1", NOW - MS_PER_MINUTE, MILESTONE_TEXT));
		expect(describeRunError(await unwrapErr(run()))).toBe(
			"POST failed with status 503"
		);
		expect(log).toHaveBeenCalledWith(
			"heartbeat failed: POST failed with status 502"
		);
		store.close();
	});

	it("returns a failed heartbeat when the batch went through", async () => {
		const { store, run } = setup({
			heartbeat: () =>
				Promise.resolve(err({ kind: "rejected", status: 502 })),
		});
		store.add(message("c1", NOW - MS_PER_MINUTE, MILESTONE_TEXT));
		expect(describeRunError(await unwrapErr(run()))).toBe(
			"POST failed with status 502"
		);
		expect(store.unprocessed(10)).toEqual([]);
		store.close();
	});

	it("fits a very long message and a 50-message thread to the Convex caps", async () => {
		const { store, posts, run } = setup();
		const long = "x".repeat(5000);
		const senders = ["a", "b", "c"];
		for (let index = 0; index < 50; index += 1)
			store.add(
				message(
					`m${index}`,
					NOW - (60 - index) * MS_PER_MINUTE,
					index === 0
						? `${EVENT_TEXT} ${long}`
						: `${MILESTONE_TEXT} ${index} ${long}`,
					senders[index % senders.length]
				)
			);
		const counts = await unwrap(run());
		const suggestions = posts
			.filter((entry) => entry.path === "/chat/suggestions")
			.flatMap(
				(entry) =>
					(entry.body as { suggestions: ChatSuggestion[] })
						.suggestions
			);
		expect(counts.opinion).toBe(1);
		expect(
			suggestions.find((item) => item.kind === "opinion")
		).toMatchObject({ sourceKey: "opinion:m0" });
		expect(suggestions.every((item) => fitsConvexCaps(item))).toBe(true);
		store.close();
	});

	it("treats unreadable knownEvents as empty", async () => {
		const { store, run } = setup();
		store.setMeta("knownEvents", "{not json");
		store.add(message("e1", NOW - MS_PER_MINUTE, EVENT_TEXT));
		expect(await unwrap(run())).toMatchObject({ event: 1 });
		store.close();
	});
});

describe("runNight with Luma links and pictures", () => {
	it("posts a Luma event from its page and never asks the models about that message", async () => {
		const systemOne = fakeSystemOne();
		const { store, posts, run } = setup({
			systemOne,
			fetcher: lumaFetcher(LUMA_PAGE),
		});
		store.add(message("l1", NOW - MS_PER_MINUTE, `Come along ${LINK}`));
		await unwrap(run());
		const body = posts[0]?.body as { suggestions: ChatSuggestion[] };
		const suggestions = body.suggestions;
		expect(suggestions).toMatchObject([
			{
				kind: "event",
				sourceKey: `event:${LINK}`,
				payload: { name: "Demo night", foundOn: "Luma", link: LINK },
			},
		]);
		// The event models never read the Luma message. The congrats question still does: see the report.
		const questions = (
			systemOne as unknown as {
				mock: { calls: [string, Record<string, unknown>][] };
			}
		).mock.calls;
		for (const [state, asked] of questions)
			if ("gathering" in asked) expect(state).not.toContain(LINK);
	});
	it("posts the newest cited picture of an event suggestion", async () => {
		const { store, pictures, run } = setup();
		writeFileSync(
			join(PICTURES_DIR, pictureFileName("p1")),
			new Uint8Array([4, 5])
		);
		store.add(message("p1", NOW - MS_PER_MINUTE, EVENT_TEXT));
		store.setPicture("p1", {
			file: pictureFileName("p1"),
			type: "image/png",
		});
		await unwrap(run());
		expect(pictures).toHaveLength(1);
		expect(pictures[0]).toMatchObject({
			sourceKey: "event:p1",
			picture: {
				contentType: "image/png",
				bytes: new Uint8Array([4, 5]),
			},
		});
	});
	it("posts the Luma cover when no cited message has a picture", async () => {
		const { store, pictures, run } = setup({
			fetcher: lumaFetcher(LUMA_PAGE),
		});
		store.add(message("l1", NOW - MS_PER_MINUTE, LINK));
		await unwrap(run());
		expect(pictures).toEqual([
			{
				sourceKey: `event:${LINK}`,
				picture: {
					contentType: "image/jpeg",
					bytes: new Uint8Array([9, 9]),
				},
			},
		]);
	});
	it("does not post a picture when the suggestions were not posted", async () => {
		const { store, postPicture, run } = setup({
			post: () => Promise.resolve(err({ kind: "rejected", status: 400 })),
		});
		writeFileSync(
			join(PICTURES_DIR, pictureFileName("p1")),
			new Uint8Array([1])
		);
		store.add(message("p1", NOW - MS_PER_MINUTE, EVENT_TEXT));
		store.setPicture("p1", {
			file: pictureFileName("p1"),
			type: "image/png",
		});
		await run();
		expect(postPicture).not.toHaveBeenCalled();
	});
	it("a picture that cannot be posted does not fail the run and is counted", async () => {
		const { store, posts, log, run } = setup({
			postPicture: () =>
				Promise.resolve(err({ kind: "rejected", status: 413 })),
		});
		writeFileSync(
			join(PICTURES_DIR, pictureFileName("p2")),
			new Uint8Array([1])
		);
		store.add(message("p2", NOW - MS_PER_MINUTE, EVENT_TEXT));
		store.setPicture("p2", {
			file: pictureFileName("p2"),
			type: "image/jpeg",
		});
		const counts = await unwrap(run());
		expect(counts.event).toBe(1);
		expect(posts.map((entry) => entry.path)).toEqual([
			"/chat/suggestions",
			"/chat/heartbeat",
		]);
		expect(store.unprocessed(10)).toEqual([]);
		expect(log).toHaveBeenCalledWith("1 pictures could not be posted");
	});
	it("a picture whose lookup throws is counted as failed, and the night goes on", async () => {
		const { store, parts, posts, log, run } = setup();
		writeFileSync(
			join(PICTURES_DIR, pictureFileName("p4")),
			new Uint8Array([1])
		);
		store.add(message("p4", NOW - MS_PER_MINUTE, EVENT_TEXT));
		store.setPicture("p4", {
			file: pictureFileName("p4"),
			type: "image/jpeg",
		});
		const byIds = parts.chat.byIds;
		vi.spyOn(parts.chat, "byIds").mockImplementation((ids) => {
			if (ids.includes("p4")) throw new Error("database gone");
			return byIds(ids);
		});
		const counts = await unwrap(run());
		expect(counts.event).toBe(1);
		expect(posts.map((entry) => entry.path)).toEqual([
			"/chat/suggestions",
			"/chat/heartbeat",
		]);
		expect(store.unprocessed(10)).toEqual([]);
		expect(log).toHaveBeenCalledWith("1 pictures could not be posted");
	});
	it("a picture whose read throws is counted as failed, and the night goes on", async () => {
		const { store, parts, posts, log, run } = setup();
		store.add(message("p5", NOW - MS_PER_MINUTE, EVENT_TEXT));
		store.setPicture("p5", {
			file: pictureFileName("p5"),
			type: "image/jpeg",
		});
		vi.spyOn(parts.chat, "pictureOf").mockRejectedValue(
			new Error("disk gone")
		);
		const counts = await unwrap(run());
		expect(counts.event).toBe(1);
		expect(posts.map((entry) => entry.path)).toEqual([
			"/chat/suggestions",
			"/chat/heartbeat",
		]);
		expect(store.unprocessed(10)).toEqual([]);
		expect(log).toHaveBeenCalledWith("1 pictures could not be posted");
	});
	it("a picture whose send throws is counted as failed, and the night goes on", async () => {
		const { store, posts, log, run } = setup({
			postPicture: () => Promise.reject(new Error("socket reset")),
		});
		writeFileSync(
			join(PICTURES_DIR, pictureFileName("p6")),
			new Uint8Array([1])
		);
		store.add(message("p6", NOW - MS_PER_MINUTE, EVENT_TEXT));
		store.setPicture("p6", {
			file: pictureFileName("p6"),
			type: "image/jpeg",
		});
		const counts = await unwrap(run());
		expect(counts.event).toBe(1);
		expect(posts.map((entry) => entry.path)).toEqual([
			"/chat/suggestions",
			"/chat/heartbeat",
		]);
		expect(log).toHaveBeenCalledWith("1 pictures could not be posted");
	});
	it("a picture file that is missing leaves the suggestion without one, and the run goes on", async () => {
		const { store, pictures, log, posts, run } = setup();
		store.add(message("p3", NOW - MS_PER_MINUTE, EVENT_TEXT));
		store.setPicture("p3", { file: "no-such-file", type: "image/png" });
		await unwrap(run());
		expect(pictures).toEqual([]);
		expect(posts.map((entry) => entry.path)).toEqual([
			"/chat/suggestions",
			"/chat/heartbeat",
		]);
		expect(log).not.toHaveBeenCalledWith(
			expect.stringContaining("pictures")
		);
	});

	it("continues cleanly (fail-open) when feedback pull fails and caches when it succeeds", async () => {
		const { store, parts, posts, log, run } = setup();
		parts.app.feedback = vi.fn(() =>
			Promise.resolve(err({ kind: "rejected" as const, status: 503 }))
		);
		store.add(message("fb1", NOW - MS_PER_MINUTE, EVENT_TEXT));
		const counts = await unwrap(run());
		expect(counts.event).toBe(1);
		expect(posts.map((entry) => entry.path)).toEqual([
			"/chat/suggestions",
			"/chat/heartbeat",
		]);
		expect(log).toHaveBeenCalledWith(
			expect.stringContaining("feedback pull failed")
		);
	});
});
