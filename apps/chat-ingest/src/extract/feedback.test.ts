import { describe, expect, it } from "vitest";

import type { FeedbackItem } from "../contract.ts";
import { matchPartnerVenue } from "../place.ts";

import { formatFeedbackContext } from "./feedback.ts";

const SAMPLE: FeedbackItem[] = [
	{
		signal: "reclassified",
		originalKind: "event",
		correctedKind: "opinion",
		excerpt: "Should Zurich startups incorporate in Delaware?",
		recordedAt: 300,
	},
	{
		signal: "locationEdited",
		originalKind: "event",
		correctedKind: "event",
		originalPlace: "Impact Hub",
		correctedLocation: "Impact Hub Zürich",
		excerpt: "AI Founders Mixer next Thursday at Impact Hub",
		recordedAt: 200,
	},
	{
		signal: "rejected",
		originalKind: "congrats",
		correctedKind: "none",
		excerpt: "Nice weather today in Zurich",
		recordedAt: 100,
	},
];

describe("formatFeedbackContext", () => {
	it("returns an empty string when there is no relevant feedback", () => {
		expect(formatFeedbackContext([], "event")).toBe("");
		expect(formatFeedbackContext([SAMPLE[2]!], "opinion")).toBe("");
	});

	it("formats relevant corrections newest-first and caps at 6 items / 1200 chars", () => {
		const block = formatFeedbackContext(SAMPLE, "event");
		expect(block).toContain("Was event, board changed to opinion");
		expect(block).toContain('Event location set to "Impact Hub Zürich"');
		expect(block).not.toContain("Nice weather");

		const many: FeedbackItem[] = Array.from({ length: 20 }, (_, index) => ({
			signal: "rejected",
			originalKind: "event",
			correctedKind: "none",
			excerpt: `Long message number ${index} `.repeat(10),
			recordedAt: 1000 + index,
		}));
		const capped = formatFeedbackContext(many, "event");
		expect(capped.length).toBeLessThanOrEqual(1200);
		expect(capped.split("\n").length - 1).toBeLessThanOrEqual(6);
	});
});

describe("matchPartnerVenue", () => {
	it("matches canonical partner venues case-insensitively and accent-insensitively", () => {
		const venues = ["Impact Hub Zürich", "ETH Zurich"];
		expect(matchPartnerVenue("impact hub zurich, viadukt", venues)).toBe(
			"Impact Hub Zürich"
		);
		expect(matchPartnerVenue("eth zürich", venues)).toBe("ETH Zurich");
		expect(matchPartnerVenue("Somewhere Else", venues)).toBeUndefined();
		expect(matchPartnerVenue(undefined, venues)).toBeUndefined();
	});
});
