import { describe, expect, it } from "vitest";

import {
	BATCH_MAX,
	CITED_MAX,
	NAME_FIELD_MAX,
	SOURCE_KEY_MAX,
	TEXT_MAX,
} from "./constants.ts";
import {
	parseBatch,
	parseHeartbeat,
	suggestionLabel,
	toStoredEvent,
} from "./suggestion.ts";

describe("toStoredEvent", () => {
	it("composes Zurich IXDTF times from a date and times", () => {
		const stored = toStoredEvent({
			name: "Demo night",
			date: "2026-12-03",
			startTime: "18:30",
			endTime: "21:00",
			place: "J floor",
			eventKind: "new",
			dateAgreed: true,
			timeGuessed: false,
			atJfloorScore: 0.9,
		});
		expect(stored.startsAtLocal).toBe(
			"2026-12-03T18:30:00+01:00[Europe/Zurich]"
		);
		expect(stored.endsAtLocal).toBe(
			"2026-12-03T21:00:00+01:00[Europe/Zurich]"
		);
	});

	it("leaves times unset when there is no date", () => {
		const stored = toStoredEvent({
			name: "Demo night",
			eventKind: "new",
			dateAgreed: false,
			timeGuessed: false,
			atJfloorScore: 0.2,
		});
		expect(stored.startsAtLocal).toBeUndefined();
		expect(stored.endsAtLocal).toBeUndefined();
	});

	const timed = {
		name: "Demo night",
		date: "2026-12-03",
		startTime: "18:30",
		endTime: "21:00",
		eventKind: "new" as const,
		dateAgreed: true,
		timeGuessed: false,
		atJfloorScore: 0.9,
	};

	it.each([
		["a non-ISO date", { date: "Thursday" }],
		["a 12-hour time", { startTime: "6pm" }],
		["an out-of-range time", { endTime: "25:99" }],
		["an impossible date", { date: "2026-02-30" }],
		["an out-of-range month", { date: "2026-13-45" }],
	])("stores %s without times", (_name, bad) => {
		const stored = toStoredEvent({ ...timed, ...bad });
		expect(stored.startsAtLocal).toBeUndefined();
		expect(stored.endsAtLocal).toBeUndefined();
		expect(stored.name).toBe("Demo night");
	});

	it("rolls an end before the start to the next day", () => {
		const stored = toStoredEvent({
			name: "Late jam",
			date: "2026-12-03",
			startTime: "22:00",
			endTime: "01:00",
			eventKind: "new",
			dateAgreed: true,
			timeGuessed: false,
			atJfloorScore: 0.5,
		});
		expect(stored.endsAtLocal).toBe(
			"2026-12-04T01:00:00+01:00[Europe/Zurich]"
		);
	});
});

const cited = {
	messageId: "msg-a",
	sentAt: 1_000,
	senderName: "Ada Example",
	text: "Demo night Thursday",
};
const opinion = {
	kind: "opinion",
	sourceKey: "opinion:msg-a",
	confidence: 0.8,
	citedMessages: [cited],
	payload: { title: "Coffee is better here" },
};
const congrats = {
	kind: "congrats",
	sourceKey: "congrats:msg-a",
	confidence: 0.7,
	citedMessages: [cited],
	payload: {
		founderName: "Ada Example",
		quote: "We closed the round",
		milestoneType: "funding",
	},
};
const event = {
	kind: "event",
	sourceKey: "event:msg-a",
	confidence: 0.9,
	citedMessages: [cited],
	payload: {
		name: "Demo night",
		date: "2026-12-03",
		eventKind: "new",
		dateAgreed: true,
		timeGuessed: false,
		atJfloorScore: 0.9,
	},
};

/** One suggestion alone in a batch is skipped, not the batch refused. */
function expectSkipped(suggestion: unknown) {
	expect(parseBatch({ suggestions: [suggestion] })).toEqual({
		suggestions: [],
		skipped: 1,
	});
}

describe("parseBatch", () => {
	it("returns a valid batch as is", () => {
		const batch = { suggestions: [event, congrats, opinion] };
		expect(parseBatch(batch)).toEqual({ ...batch, skipped: 0 });
	});

	it("accepts an empty batch", () => {
		expect(parseBatch({ suggestions: [] })).toEqual({
			suggestions: [],
			skipped: 0,
		});
	});

	it("keeps the good suggestions and counts the bad one", () => {
		const bad = { ...opinion, sourceKey: "x".repeat(SOURCE_KEY_MAX + 1) };
		expect(parseBatch({ suggestions: [bad, congrats, "junk"] })).toEqual({
			suggestions: [congrats],
			skipped: 2,
		});
	});

	it("rejects a batch over BATCH_MAX", () => {
		const suggestions = Array.from(
			{ length: BATCH_MAX + 1 },
			() => opinion
		);
		expect(parseBatch({ suggestions })).toBeNull();
	});

	it("accepts a batch of exactly BATCH_MAX", () => {
		const suggestions = Array.from({ length: BATCH_MAX }, () => opinion);
		expect(parseBatch({ suggestions })?.suggestions).toHaveLength(
			BATCH_MAX
		);
	});

	it("skips a cited list over CITED_MAX", () => {
		const citedMessages = Array.from(
			{ length: CITED_MAX + 1 },
			() => cited
		);
		expectSkipped({ ...opinion, citedMessages });
	});

	it("counts code points, as the bot clamps them", () => {
		const text = "\u{1F680}".repeat(TEXT_MAX);
		const suggestion = { ...opinion, citedMessages: [{ ...cited, text }] };
		expect(parseBatch({ suggestions: [suggestion] })).toEqual({
			suggestions: [suggestion],
			skipped: 0,
		});
		expectSkipped({
			...opinion,
			citedMessages: [{ ...cited, text: `${text}x` }],
		});
	});

	it("skips a name over NAME_FIELD_MAX", () => {
		const senderName = "x".repeat(NAME_FIELD_MAX + 1);
		expectSkipped({
			...opinion,
			citedMessages: [{ ...cited, senderName }],
		});
	});

	it("skips a source key over SOURCE_KEY_MAX", () => {
		expectSkipped({
			...opinion,
			sourceKey: "x".repeat(SOURCE_KEY_MAX + 1),
		});
	});

	it("skips an unknown kind", () => {
		expectSkipped({ ...opinion, kind: "gossip" });
	});

	it("skips a payload that does not fit its kind", () => {
		expectSkipped({ ...opinion, payload: congrats.payload });
	});

	it("skips a wrong event kind literal", () => {
		expectSkipped({
			...event,
			payload: { ...event.payload, eventKind: "moved" },
		});
	});

	it("drops a matched event id from the bot: Convex sets it itself", () => {
		const parsed = parseBatch({
			suggestions: [
				{
					...event,
					payload: { ...event.payload, matchedEventId: "event1" },
				},
			],
		});
		expect(parsed).toEqual({ suggestions: [event], skipped: 0 });
		expect(parsed?.suggestions[0].payload).not.toHaveProperty(
			"matchedEventId"
		);
	});

	it("rejects a non-object body and a missing suggestions list", () => {
		expect(parseBatch(null)).toBeNull();
		expect(parseBatch([])).toBeNull();
		expect(parseBatch({})).toBeNull();
	});
});

describe("parseHeartbeat", () => {
	const heartbeat = {
		connected: true,
		loggedOut: false,
		lastRunAt: 5,
		counts: { event: 1, congrats: 0, opinion: 2 },
		outcome: "done",
	};

	it("returns a valid heartbeat as is", () => {
		expect(parseHeartbeat(heartbeat)).toEqual(heartbeat);
		expect(parseHeartbeat(heartbeat)).not.toBe(heartbeat);
	});

	it("takes the report of a bot from before outcomes", () => {
		const parsed = parseHeartbeat({ ...heartbeat, outcome: undefined });
		expect(parsed).toMatchObject({ connected: true });
		expect(parsed).not.toHaveProperty("outcome");
	});

	it("rejects a missing counts object and a wrong type", () => {
		expect(parseHeartbeat({ ...heartbeat, counts: undefined })).toBeNull();
		expect(parseHeartbeat({ ...heartbeat, connected: "yes" })).toBeNull();
		expect(parseHeartbeat({ ...heartbeat, outcome: "odd" })).toBeNull();
		expect(parseHeartbeat({ ...heartbeat, lastRunAt: "now" })).toBeNull();
	});
});

function withExtra(value: object) {
	return { ...value, extra: "x" };
}

describe("parsers drop unknown keys", () => {
	it("drops an extra key at the top level", () => {
		const batch = { suggestions: [event, congrats, opinion] };
		const parsed = parseBatch(withExtra(batch));
		expect(parsed).toEqual({ ...batch, skipped: 0 });
		expect(parsed).not.toHaveProperty("extra");
	});

	it("drops an extra key in a suggestion", () => {
		const parsed = parseBatch({ suggestions: [withExtra(opinion)] });
		expect(parsed).toEqual({ suggestions: [opinion], skipped: 0 });
		expect(parsed?.suggestions[0]).not.toHaveProperty("extra");
	});

	it("drops an extra key in a payload", () => {
		const parsed = parseBatch({
			suggestions: [
				{ ...event, payload: withExtra(event.payload) },
				{ ...congrats, payload: withExtra(congrats.payload) },
				{ ...opinion, payload: withExtra(opinion.payload) },
			],
		});
		expect(parsed).toEqual({
			suggestions: [event, congrats, opinion],
			skipped: 0,
		});
		const suggestions = parsed?.suggestions ?? [];
		for (const suggestion of suggestions)
			expect(suggestion.payload).not.toHaveProperty("extra");
	});

	it("drops an extra key in a cited message", () => {
		const parsed = parseBatch({
			suggestions: [{ ...opinion, citedMessages: [withExtra(cited)] }],
		});
		expect(parsed).toEqual({ suggestions: [opinion], skipped: 0 });
		expect(parsed?.suggestions[0].citedMessages[0]).not.toHaveProperty(
			"extra"
		);
	});

	it("drops an extra key in a heartbeat and its counts", () => {
		const heartbeat = {
			connected: true,
			loggedOut: false,
			counts: { event: 1, congrats: 0, opinion: 2 },
			outcome: "failed",
		};
		const parsed = parseHeartbeat({
			...withExtra(heartbeat),
			counts: withExtra(heartbeat.counts),
		});
		expect(parsed).toEqual(heartbeat);
		expect(parsed).not.toHaveProperty("extra");
		expect(parsed?.counts).not.toHaveProperty("extra");
	});
});

describe("suggestionLabel", () => {
	it("labels an event by its name", () => {
		expect(
			suggestionLabel({
				payload: {
					kind: "event",
					event: {
						name: "Demo night",
						eventKind: "new",
						dateAgreed: true,
						timeGuessed: false,
						atJfloorScore: 0.9,
					},
				},
			})
		).toBe("Demo night");
	});

	it("labels an opinion by its title", () => {
		expect(
			suggestionLabel({
				payload: { kind: "opinion", opinion: { title: "Tabs win" } },
			})
		).toBe("Tabs win");
	});

	it("labels a congrats by its milestone", () => {
		expect(
			suggestionLabel({
				payload: {
					kind: "congrats",
					congrats: {
						founderName: "Ada Example",
						quote: "We closed the round",
						milestoneType: "funding",
					},
				},
			})
		).toBe("Congrats suggestion: funding");
	});

	it("never holds the founder, the quote, the ask or a cited message", () => {
		const label = suggestionLabel({
			payload: {
				kind: "congrats",
				congrats: {
					founderName: "Jane Example",
					quote: "Private quote text",
					ask: "Private ask text",
					milestoneType: "launch",
				},
			},
		});
		expect(label).toBe("Congrats suggestion: launch");
		expect(label).not.toContain("Jane Example");
		expect(label).not.toContain("Private quote text");
		expect(label).not.toContain("Private ask text");
	});
});

describe("cited speaker and doubt flag", () => {
	it("keeps the bot's speaker number and doubt flag on a cited message", () => {
		const doubted = { ...cited, speaker: 2, isDoubted: true };
		const parsed = parseBatch({
			suggestions: [{ ...opinion, citedMessages: [doubted] }],
		});
		expect(parsed?.suggestions[0]?.citedMessages).toEqual([
			{ ...cited, speaker: 2, isDoubted: true },
		]);
	});

	it("skips a suggestion whose speaker is not a number", () => {
		expectSkipped({
			...opinion,
			citedMessages: [{ ...cited, speaker: "two" }],
		});
	});

	it("skips a suggestion whose doubt flag is not a boolean", () => {
		expectSkipped({
			...opinion,
			citedMessages: [{ ...cited, isDoubted: "yes" }],
		});
	});
});

// --- The event fields the bot may add: endDate, description, link, foundOn.

const EVENT_BASE = {
	name: "Demo night",
	date: "2026-12-03",
	startTime: "18:30",
	endTime: "20:30",
	eventKind: "new" as const,
	dateAgreed: true,
	timeGuessed: false,
	atJfloorScore: 0.9,
};

function eventBatch(payload: Record<string, unknown>) {
	return parseBatch({
		suggestions: [
			{
				kind: "event",
				sourceKey: "event:new-fields",
				confidence: 0.9,
				citedMessages: [
					{
						messageId: "m1",
						sentAt: 1,
						senderName: "Ada",
						text: "x",
					},
				],
				payload: { ...EVENT_BASE, ...payload },
			},
		],
	});
}

describe("toStoredEvent endDate", () => {
	it("a real endDate on another day wins over the next-day rule", () => {
		const stored = toStoredEvent({
			...EVENT_BASE,
			endTime: "10:00",
			endDate: "2026-12-05",
		});
		expect(stored.endsAtLocal?.slice(0, 10)).toBe("2026-12-05");
	});
	it("an endDate that ends before the start counts as missing: the next-day rule applies", () => {
		const stored = toStoredEvent({
			...EVENT_BASE,
			endTime: "10:00",
			endDate: "2026-12-01",
		});
		expect(stored.endsAtLocal?.slice(0, 10)).toBe("2026-12-04");
	});
	it("an endDate that is not a real date counts as missing", () => {
		const stored = toStoredEvent({
			...EVENT_BASE,
			endTime: "10:00",
			endDate: "2026-02-30",
		});
		expect(stored.endsAtLocal?.slice(0, 10)).toBe("2026-12-04");
	});
	it("is not stored as a field of its own", () => {
		const stored = toStoredEvent({ ...EVENT_BASE, endDate: "2026-12-05" });
		expect(stored).not.toHaveProperty("endDate");
	});
});

describe("parseBatch event link, description and foundOn", () => {
	it("keeps an https link within the app's link check", () => {
		const batch = eventBatch({ link: "https://example.com/rsvp" });
		expect(batch?.suggestions[0]?.payload).toMatchObject({
			link: "https://example.com/rsvp",
		});
	});
	it("drops a link that is not https, and keeps the suggestion", () => {
		const batch = eventBatch({ link: "http://example.com/rsvp" });
		expect(batch?.skipped).toBe(0);
		expect(batch?.suggestions[0]?.payload).not.toHaveProperty("link");
	});
	it("drops a link over 2000 characters, and keeps the suggestion", () => {
		const batch = eventBatch({
			link: `https://example.com/${"a".repeat(2000)}`,
		});
		expect(batch?.skipped).toBe(0);
		expect(batch?.suggestions[0]?.payload).not.toHaveProperty("link");
	});
	it("drops a description over 1000 characters, and keeps the suggestion", () => {
		const batch = eventBatch({ description: "d".repeat(1001) });
		expect(batch?.skipped).toBe(0);
		expect(batch?.suggestions[0]?.payload).not.toHaveProperty(
			"description"
		);
	});
	it("keeps a description of 1000 characters", () => {
		const batch = eventBatch({ description: "d".repeat(1000) });
		expect(batch?.suggestions[0]?.payload).toMatchObject({
			description: "d".repeat(1000),
		});
	});
	it("keeps foundOn as the bot sends it", () => {
		const batch = eventBatch({ foundOn: "Luma" });
		expect(batch?.suggestions[0]?.payload).toMatchObject({
			foundOn: "Luma",
		});
	});
	it("keeps placeUnknown only when it is true", () => {
		const unknown = eventBatch({ placeUnknown: true });
		expect(unknown?.suggestions[0]?.payload).toMatchObject({
			placeUnknown: true,
		});
		const odd = eventBatch({ placeUnknown: "yes" });
		expect(odd?.suggestions).toHaveLength(1);
		expect(odd?.suggestions[0]?.payload).not.toHaveProperty("placeUnknown");
	});
	it("drops a foundOn that is not text, and keeps the suggestion", () => {
		const batch = eventBatch({ foundOn: 5 });
		expect(batch?.skipped).toBe(0);
		expect(batch?.suggestions[0]?.payload).not.toHaveProperty("foundOn");
	});
});
