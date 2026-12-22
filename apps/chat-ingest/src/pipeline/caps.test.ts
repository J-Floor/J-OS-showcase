import { describe, expect, it } from "vitest";

import {
	CITED_MAX,
	DESCRIPTION_MAX,
	LINK_MAX,
	NAME_FIELD_MAX,
	SOURCE_KEY_MAX,
	TEXT_MAX,
	type ChatSuggestion,
	type CitedMessage,
} from "../contract.ts";

import { clip, withinCaps } from "./caps.ts";

function cited(index: number, text = "hello"): CitedMessage {
	return {
		messageId: `msg-${index}`,
		sentAt: index,
		senderName: "Ada Example",
		text,
	};
}

describe("clip", () => {
	it("keeps a short text as it is", () => {
		expect(clip("hello", 10)).toBe("hello");
	});
	it("never splits an emoji and stays within the UTF-16 length", () => {
		const clipped = clip("ab🎉cd", 3);
		expect(clipped).toBe("ab");
		expect(clip("🎉🎉🎉", 5)).toBe("🎉🎉");
	});
});

describe("withinCaps", () => {
	it("cuts cited texts, sender names and keeps the newest cited messages", () => {
		const long = "x".repeat(TEXT_MAX + 1000);
		const [suggestion] = withinCaps([
			{
				kind: "opinion",
				sourceKey: "opinion:msg-0",
				confidence: 1,
				citedMessages: Array.from(
					{ length: CITED_MAX + 10 },
					(_, index) => ({
						...cited(index, long),
						senderName: "n".repeat(NAME_FIELD_MAX + 1),
					})
				),
				payload: { title: "t".repeat(NAME_FIELD_MAX + 1) },
			},
		]);
		expect(suggestion?.citedMessages).toHaveLength(CITED_MAX);
		expect(suggestion?.citedMessages[0]?.messageId).toBe("msg-10");
		expect(suggestion?.citedMessages[0]?.text).toHaveLength(TEXT_MAX);
		expect(suggestion?.citedMessages[0]?.senderName).toHaveLength(
			NAME_FIELD_MAX
		);
		expect(
			suggestion?.kind === "opinion" && suggestion.payload.title
		).toHaveLength(NAME_FIELD_MAX);
	});

	it("cuts event names and places, and congrats names, quotes and asks", () => {
		const long = "y".repeat(DESCRIPTION_MAX + 1);
		const suggestions: ChatSuggestion[] = [
			{
				kind: "event",
				sourceKey: "event:msg-1",
				confidence: 1,
				citedMessages: [cited(1)],
				payload: {
					name: long,
					place: long,
					eventKind: "new",
					dateAgreed: false,
					timeGuessed: false,
					atJfloorScore: 1,
				},
			},
			{
				kind: "congrats",
				sourceKey: "congrats:msg-2",
				confidence: 1,
				citedMessages: [cited(2)],
				payload: {
					founderName: long,
					quote: long,
					ask: long,
					milestoneType: "funding",
				},
			},
		];
		const [event, congrats] = withinCaps(suggestions);
		expect(event?.payload).toMatchObject({
			name: "y".repeat(NAME_FIELD_MAX),
			place: "y".repeat(NAME_FIELD_MAX),
		});
		expect(congrats?.payload).toMatchObject({
			founderName: "y".repeat(NAME_FIELD_MAX),
			quote: "y".repeat(DESCRIPTION_MAX),
			ask: "y".repeat(DESCRIPTION_MAX),
		});
	});

	it("leaves out a suggestion whose source key is over its cap", () => {
		const suggestion: ChatSuggestion = {
			kind: "opinion",
			sourceKey: `opinion:${"k".repeat(SOURCE_KEY_MAX)}`,
			confidence: 1,
			citedMessages: [cited(1)],
			payload: { title: "Remote work" },
		};
		expect(withinCaps([suggestion])).toEqual([]);
	});
});

/** A Luma event suggestion with the given payload fields. */
function lumaEvent(payload: Record<string, unknown>): ChatSuggestion {
	return {
		kind: "event",
		sourceKey: "event:https://luma.com/sample-event",
		confidence: 1,
		citedMessages: [],
		payload: {
			name: "Demo night",
			eventKind: "new",
			dateAgreed: true,
			timeGuessed: false,
			atJfloorScore: 1,
			foundOn: "Luma",
			...payload,
		} as never,
	};
}

describe("withinCaps for Luma fields", () => {
	it("cuts the description to the description cap and keeps the end date", () => {
		const [fitted] = withinCaps([
			lumaEvent({
				description: "d".repeat(DESCRIPTION_MAX + 5),
				endDate: "2027-01-08",
				endTime: "14:00",
			}),
		]);
		expect(
			fitted?.kind === "event" && fitted.payload.description
		).toHaveLength(DESCRIPTION_MAX);
		expect(fitted?.kind === "event" && fitted.payload).toMatchObject({
			endDate: "2027-01-08",
			endTime: "14:00",
			foundOn: "Luma",
		});
	});
	it("keeps the placeUnknown flag", () => {
		const [fitted] = withinCaps([
			lumaEvent({ placeUnknown: true, atJfloorScore: 0.5 }),
		]);
		expect(fitted?.kind === "event" && fitted.payload).toMatchObject({
			placeUnknown: true,
			atJfloorScore: 0.5,
		});
	});
	it("drops a link over the link cap but keeps the suggestion", () => {
		const link = `https://luma.com/${"x".repeat(LINK_MAX)}`;
		const [fitted] = withinCaps([lumaEvent({ link })]);
		expect(fitted).toBeDefined();
		expect(fitted?.kind === "event" && fitted.payload).not.toHaveProperty(
			"link"
		);
	});
	it("keeps a link within the cap", () => {
		const [fitted] = withinCaps([
			lumaEvent({ link: "https://luma.com/sample-event" }),
		]);
		expect(fitted?.kind === "event" && fitted.payload.link).toBe(
			"https://luma.com/sample-event"
		);
	});
});
