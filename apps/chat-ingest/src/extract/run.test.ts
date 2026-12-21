import { err, ok, type Result } from "neverthrow";
import { describe, expect, it, vi } from "vitest";

import {
	CITED_MAX,
	NAME_FIELD_MAX,
	SOURCE_KEY_MAX,
	TEXT_MAX,
	type ChatSuggestion,
} from "../contract.ts";
import type { Chat, Sidecar, SystemOne } from "../pipeline/shared.ts";
import type { PostError } from "../post.ts";
import { MessageStore, type StoredMessage } from "../store.ts";
import { unwrap, unwrapErr } from "../test-helpers.ts";

import { chunkBySize, describeRunError, runNight } from "./run.ts";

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
		senderHash: sender,
		senderName: `Name ${sender}`,
		text,
		phoneKey: null,
		preview: null,
		quotedId: null,
		mentions: [],
	};
}

function fakeSystemOne(): SystemOne {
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
	}) as unknown as SystemOne;
}

function fakeChat(): Chat {
	return vi.fn(() => Promise.resolve(ok(null)));
}
const chat = fakeChat();
const sidecar = {
	spans: vi.fn(() => Promise.resolve(ok({}))),
	dates: vi.fn(() => Promise.resolve(ok({}))),
} as unknown as Sidecar;

function setup(
	options: {
		systemOne?: SystemOne;
		post?: () => Promise<Result<void, PostError>>;
		heartbeat?: () => Promise<Result<void, PostError>>;
	} = {}
) {
	const store = new MessageStore(":memory:");
	const posts: { path: string; body: unknown }[] = [];
	const log = vi.fn();
	const post = vi.fn((path: string, body: unknown) => {
		posts.push({ path, body });
		if (path === "/chat/suggestions" && options.post) return options.post();
		if (path === "/chat/heartbeat" && options.heartbeat)
			return options.heartbeat();
		return Promise.resolve(ok());
	});
	function run() {
		return runNight({
			store,
			systemOne: options.systemOne ?? fakeSystemOne(),
			chat,
			sidecar,
			post,
			log,
			nameOfMention: () => null,
			now: NOW,
		});
	}
	return { store, posts, log, run };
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
		) as unknown as SystemOne;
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
		expect(posts[1]?.body).toMatchObject({ lastRunAt: NOW });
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
