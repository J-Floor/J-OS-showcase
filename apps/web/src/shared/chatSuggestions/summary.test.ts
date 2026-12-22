import { describe, expect, it } from "vitest";

import type { Doc } from "../../../convex/_generated/dataModel";

import { detailOf, kindLabel, summaryOf, titleOf } from "./summary.ts";

const base = {
	_creationTime: 0,
	status: "pending",
	confidence: 0.9,
	firstSeenAt: 0,
	citedMessages: [],
};

const eventRow = {
	...base,
	_id: "s1",
	kind: "event",
	payload: {
		kind: "event",
		event: {
			name: "Demo night",
			eventKind: "new",
			dateAgreed: true,
			timeGuessed: false,
			atJfloorScore: 0.8,
		},
	},
} as unknown as Doc<"chatSuggestions">;

const congratsRow = {
	...base,
	_id: "s2",
	kind: "congrats",
	payload: {
		kind: "congrats",
		congrats: {
			founderName: "Ada Example",
			quote: "We closed our seed round",
			milestoneType: "funding",
		},
	},
} as unknown as Doc<"chatSuggestions">;

const opinionRow = {
	...base,
	_id: "s3",
	kind: "opinion",
	payload: { kind: "opinion", opinion: { title: "Pricing for B2B pilots" } },
} as unknown as Doc<"chatSuggestions">;

describe("summaryOf", () => {
	it("names the event", () => {
		expect(summaryOf(eventRow)).toBe("Demo night");
	});
	it("quotes the founder", () => {
		expect(summaryOf(congratsRow)).toBe("We closed our seed round");
	});
	it("gives the opinion title", () => {
		expect(summaryOf(opinionRow)).toBe("Pricing for B2B pilots");
	});
});

describe("titleOf", () => {
	it("names an event or opinion, and only the kind of a congrats", () => {
		expect(titleOf(eventRow)).toBe("Demo night");
		expect(titleOf(congratsRow)).toBe("Congrats");
	});
});

describe("detailOf", () => {
	it("says when, which milestone, or how long the thread is", () => {
		expect(detailOf(eventRow)).toBe("No date");
		expect(detailOf(congratsRow)).toBe("funding");
		expect(detailOf(opinionRow)).toBe("0 messages");
	});
});

describe("kindLabel", () => {
	it("labels each kind", () => {
		expect(kindLabel("event")).toBe("Event");
		expect(kindLabel("congrats")).toBe("Congrats");
		expect(kindLabel("opinion")).toBe("Opinion");
	});
});

const DAY = 86_400_000;
function approvedUntil(tvUntil: number) {
	return detailOf({ ...congratsRow, status: "approved", tvUntil });
}

describe("detailOf on the TV", () => {
	it("says until when a slide shows, then since when it is off", () => {
		expect(approvedUntil(Date.now() + DAY)).toMatch(
			/^funding · On the TV until /
		);
		expect(approvedUntil(Date.now() - DAY)).toMatch(
			/^funding · Off the TV since /
		);
	});
	it("says nothing of the TV without a slide", () => {
		expect(detailOf({ ...congratsRow, status: "approved" })).toBe(
			"funding"
		);
	});
});
