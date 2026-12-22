import { ok } from "neverthrow";
import { describe, expect, it, vi } from "vitest";

import type { StoredMessage } from "../chat.ts";
import type { Models } from "../models.ts";
import type { Answer } from "../models/systemOne.ts";
import { unwrap } from "../test-helpers.ts";

import { extractEvents, type KnownEvent } from "./events.ts";

const SENT_AT = Date.UTC(2026, 10, 27, 8, 0, 0);
const TEXT = "Demo night Thursday 3 December at 18:30 at J floor";

const message: StoredMessage = {
	id: "msg-1",
	sentAt: SENT_AT,
	chatId: "chat-1",
	senderHash: "hash-a",
	senderName: "Ada",
	text: TEXT,
	phoneKey: null,
	preview: null,
	quotedId: null,
	mentions: [],
};

type Options = {
	gathering?: number;
	kind?: string;
	match?: { choice: string; probability: number };
	spanDate?: string | null;
	llmDate?: string | null;
	llm?: unknown;
	spanTime?: boolean;
	bareSpans?: boolean;
};

function fakes(options: Options = {}) {
	const decide = vi.fn(
		(_state: string, questions: Record<string, unknown>) => {
			const answers: Record<string, Answer> = {};
			if ("gathering" in questions) {
				answers.gathering = {
					type: "noul",
					noul: options.gathering ?? 0.9,
				};
				answers.at_jfloor = { type: "noul", noul: 0.8 };
				answers.kind = {
					type: "choice",
					choice: options.kind ?? "new",
					probabilities: {},
					confidence: 1,
				};
			}
			if ("match" in questions) {
				const { choice, probability } = options.match ?? {
					choice: "none",
					probability: 1,
				};
				answers.match = {
					type: "choice",
					choice,
					probabilities: { [choice]: probability },
					confidence: probability,
				};
			}
			return Promise.resolve(ok(answers));
		}
	) as unknown as Models["decide"] & ReturnType<typeof vi.fn>;
	const chat = vi.fn(() =>
		Promise.resolve(
			ok(
				options.llm ?? {
					title: "Demo Night",
					date_phrase: "Thursday",
					time: "18.30",
					end_time: null,
					place: "J floor",
				}
			)
		)
	) as unknown as Models["extract"];
	const spans = vi.fn((items: { id: string }[]) =>
		Promise.resolve(
			ok(
				Object.fromEntries(
					items.map(({ id }) => [
						id,
						options.bareSpans
							? {}
							: {
									title: [
										{
											text: "Demo night",
											start: 0,
											end: 10,
										},
									],
									date: [
										{
											text: "Thursday",
											start: 11,
											end: 19,
										},
									],
									time:
										options.spanTime === false
											? []
											: [
													{
														text: "18:30",
														start: 32,
														end: 37,
													},
												],
								},
					])
				)
			)
		)
	);
	const dates = vi.fn((requests: { id: string }[]) =>
		Promise.resolve(
			ok(
				Object.fromEntries(
					requests.map(({ id }) => [
						id,
						id.endsWith(":spans")
							? (options.spanDate ?? "2026-12-03T18:30")
							: (options.llmDate ?? "2026-12-03"),
					])
				)
			)
		)
	);
	return { decide, chat, spans, dates };
}

function noLookup(): StoredMessage[] {
	return [];
}

function knownEvent(
	overrides: Partial<KnownEvent> = {},
	payload: { name?: string; date?: string } = {}
): KnownEvent {
	return {
		sourceKey: "event:old-1",
		postedAt: SENT_AT - 1000,
		confidence: 0.7,
		payload: {
			name: payload.name ?? "Demo night",
			date: payload.date ?? "2026-12-03",
			startTime: "18:30",
			endTime: "20:30",
			place: "J floor",
			eventKind: "new",
			dateAgreed: true,
			timeGuessed: false,
			atJfloorScore: 0.8,
		},
		baseKind: "new",
		citedMessageIds: ["old-msg"],
		...overrides,
	};
}

function run(
	options: Options = {},
	known: KnownEvent[] = [],
	messages = [message],
	lookup: (ids: string[]) => StoredMessage[] = noLookup
) {
	const fake = fakes(options);
	const found = extractEvents(messages, {
		decide: fake.decide,
		extract: fake.chat,
		findSpans: fake.spans,
		readDates: fake.dates,
		known,
		lookup,
		now: SENT_AT,
	}).then((extracted) => extracted._unsafeUnwrap());
	return {
		...fake,
		found: found.then((items) => ({
			suggestions: items.map((item) => item.suggestion),
			known: items.flatMap((item) => (item.known ? [item.known] : [])),
		})),
		result: found.then((items) => items.map((item) => item.suggestion)),
	};
}

describe("extractEvents", () => {
	it("yields nothing and skips the models below the gathering threshold", async () => {
		const { result, spans, dates, chat } = run({ gathering: 0.3 });
		expect(await result).toEqual([]);
		expect(spans).not.toHaveBeenCalled();
		expect(dates).not.toHaveBeenCalled();
		expect(chat).not.toHaveBeenCalled();
	});

	it("builds an event suggestion from a flagged message", async () => {
		const { result } = run();
		expect(await result).toEqual([
			{
				kind: "event",
				sourceKey: "event:msg-1",
				confidence: 0.9,
				citedMessages: [
					{
						messageId: "msg-1",
						sentAt: SENT_AT,
						senderName: "Ada",
						text: TEXT,
					},
				],
				payload: {
					name: "Demo night",
					date: "2026-12-03",
					startTime: "18:30",
					endTime: "20:30",
					place: "J floor",
					eventKind: "new",
					dateAgreed: true,
					timeGuessed: false,
					atJfloorScore: 0.8,
				},
			},
		]);
	});

	it("sends the Zurich message time as the date base", async () => {
		const { result, dates } = run();
		await result;
		expect(dates).toHaveBeenCalledWith([
			{
				id: "msg-1:spans",
				phrase: "Thursday 18:30",
				base: "2026-11-27T09:00:00",
			},
			{
				id: "msg-1:llm",
				phrase: "Thursday 18:30",
				base: "2026-11-27T09:00:00",
			},
		]);
	});

	it("marks the date unagreed and guesses the time when the extractors differ", async () => {
		const { result } = run({
			spanTime: false,
			spanDate: "2026-12-03",
			llmDate: "2026-12-10",
			llm: {
				title: null,
				date_phrase: "next week",
				time: null,
				end_time: null,
				place: null,
			},
		});
		const [suggestion] = await result;
		expect(suggestion?.payload).toMatchObject({
			name: "Demo night",
			date: "2026-12-03",
			startTime: "18:00",
			endTime: "20:00",
			dateAgreed: false,
			timeGuessed: true,
		});
	});

	it("falls back to the message start when no title is found and survives a null LLM reply", async () => {
		const fake = fakes();
		fake.spans.mockResolvedValue(ok({ "msg-1": {} }));
		(fake.chat as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
			ok(null)
		);
		const [found] = await unwrap(
			extractEvents([message], {
				decide: fake.decide,
				extract: fake.chat,
				findSpans: fake.spans,
				readDates: fake.dates,
				known: [],
				lookup: noLookup,
				now: SENT_AT,
			})
		);
		expect(found?.suggestion.payload).toMatchObject({
			name: TEXT.slice(0, 60),
		});
		expect(found?.suggestion.payload).not.toHaveProperty("date");
		expect(found?.suggestion.payload).not.toHaveProperty("place");
	});

	it("reuses a known sourceKey and asks the model with the known names", async () => {
		const known = [
			knownEvent(
				{ sourceKey: "event:old-1" },
				{ name: "Other thing", date: "2026-12-01" }
			),
			knownEvent({ sourceKey: "event:old-2" }),
		];
		const { result, decide } = run(
			{ match: { choice: "k1", probability: 0.8 } },
			known
		);
		const [suggestion] = await result;
		expect(suggestion?.sourceKey).toBe("event:old-2");
		const matchCall = decide.mock.calls.find(
			([, questions]) => "match" in questions
		);
		expect(matchCall?.[1]).toMatchObject({
			match: {
				criteria: {
					k0: "Other thing on 2026-12-01",
					k1: "Demo night on 2026-12-03",
					none: "None of these",
				},
			},
		});
	});

	it("keeps its own sourceKey on none or a weak match", async () => {
		const known = [knownEvent()];
		const none = await run(
			{ match: { choice: "none", probability: 1 } },
			known
		).result;
		const weak = await run(
			{ match: { choice: "k0", probability: 0.4 } },
			known
		).result;
		expect(none[0]?.sourceKey).toBe("event:msg-1");
		expect(weak[0]?.sourceKey).toBe("event:msg-1");
	});

	it("adds a time-only change to the known event and keeps its title and date", async () => {
		const oldMessage = {
			...message,
			id: "old-msg",
			sentAt: SENT_AT - 5000,
		};
		const followUp = { ...message, id: "msg-2", text: "Moved to 19:00" };
		const lookup = vi.fn(() => [oldMessage]);
		const { result } = run(
			{
				kind: "change",
				bareSpans: true,
				match: { choice: "k0", probability: 0.9 },
				llm: {
					title: null,
					date_phrase: null,
					time: "19:00",
					end_time: null,
					place: null,
				},
			},
			[knownEvent()],
			[followUp],
			lookup
		);
		const [suggestion] = await result;
		expect(lookup).toHaveBeenCalledWith(["old-msg", "msg-2"]);
		expect(suggestion?.sourceKey).toBe("event:old-1");
		expect(
			suggestion?.citedMessages.map((cited) => cited.messageId)
		).toEqual(["old-msg", "msg-2"]);
		expect(suggestion?.payload).toMatchObject({
			name: "Demo night",
			date: "2026-12-03",
			startTime: "19:00",
			endTime: "21:00",
			place: "J floor",
			eventKind: "change",
			dateAgreed: true,
			timeGuessed: false,
		});
	});

	it("keeps the higher confidence of the known event and the follow-up", async () => {
		const options = { match: { choice: "k0", probability: 0.9 } };
		const [lower] = await run(options, [knownEvent({ confidence: 0.7 })])
			.result;
		const [higher] = await run(options, [knownEvent({ confidence: 0.95 })])
			.result;
		expect(lower?.confidence).toBeCloseTo(0.9);
		expect(higher?.confidence).toBeCloseTo(0.95);
	});

	it("marks a cancel follow-up as cancel and keeps the title", async () => {
		const followUp = { ...message, id: "msg-2", text: "Demo night is off" };
		const { result } = run(
			{
				kind: "cancel",
				bareSpans: true,
				match: { choice: "k0", probability: 0.9 },
				llm: {
					title: null,
					date_phrase: null,
					time: null,
					end_time: null,
					place: null,
				},
				spanDate: null,
				llmDate: null,
			},
			[knownEvent()],
			[followUp]
		);
		const [suggestion] = await result;
		expect(suggestion?.payload).toMatchObject({
			name: "Demo night",
			eventKind: "cancel",
			date: "2026-12-03",
			startTime: "18:30",
		});
	});

	it("merges two messages about one new event in the same run", async () => {
		const first = message;
		const second = { ...message, id: "msg-2", sentAt: SENT_AT + 1000 };
		const { result: pending } = run(
			{ match: { choice: "k0", probability: 0.9 } },
			[],
			[first, second],
			(ids) => [first, second].filter((stored) => ids.includes(stored.id))
		);
		const result = await pending;
		expect(result).toHaveLength(1);
		expect(result[0]?.sourceKey).toBe("event:msg-1");
		expect(
			result[0]?.citedMessages.map((cited) => cited.messageId)
		).toEqual(["msg-1", "msg-2"]);
	});

	it("ignores known events older than 30 days", async () => {
		const stale = knownEvent({ postedAt: SENT_AT - 31 * 86_400_000 });
		const { result, decide } = run(
			{ match: { choice: "k0", probability: 0.9 } },
			[stale]
		);
		const [suggestion] = await result;
		expect(suggestion?.sourceKey).toBe("event:msg-1");
		expect(decide).toHaveBeenCalledTimes(1);
	});

	it("returns the known entry of each suggestion with its base kind", async () => {
		const { suggestions, known } = await run().found;
		expect(known).toEqual([
			{
				sourceKey: "event:msg-1",
				postedAt: SENT_AT,
				confidence: 0.9,
				payload: suggestions[0]?.payload,
				baseKind: "new",
				citedMessageIds: ["msg-1"],
			},
		]);
	});

	it("sends a reminder after a change as new, keeping the base kind", async () => {
		const match = { choice: "k0", probability: 0.9 };
		const changed = await run({ kind: "change", match }, [knownEvent()])
			.found;
		expect(changed.suggestions[0]?.payload).toMatchObject({
			eventKind: "change",
		});
		expect(changed.known[0]?.baseKind).toBe("new");
		const [reminder] = await run({ kind: "new", match }, changed.known)
			.result;
		expect(reminder?.payload).toMatchObject({ eventKind: "new" });
	});

	it("sends a re-announcement after a cancel as a change, and the base goes back to new", async () => {
		const match = { choice: "k0", probability: 0.9 };
		const cancelled = await run({ kind: "cancel", match }, [knownEvent()])
			.found;
		expect(cancelled.known[0]?.baseKind).toBe("cancel");
		const reannounced = await run({ kind: "new", match }, cancelled.known)
			.found;
		expect(reannounced.suggestions[0]?.payload).toMatchObject({
			eventKind: "change",
		});
		expect(reannounced.known[0]?.baseKind).toBe("new");
	});

	it("does not ask the dedup question without known events", async () => {
		const { result, decide } = run();
		await result;
		expect(decide).toHaveBeenCalledTimes(1);
	});

	it("takes eventKind from the kind answer and maps noise to new", async () => {
		const kinds: string[] = [];
		for (const kind of ["cancel", "change", "noise"]) {
			const [suggestion] = await run({ kind }).result;
			kinds.push(
				suggestion?.kind === "event" ? suggestion.payload.eventKind : ""
			);
		}
		expect(kinds).toEqual(["cancel", "change", "new"]);
	});
});
