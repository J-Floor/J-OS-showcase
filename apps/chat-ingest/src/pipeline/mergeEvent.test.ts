import { describe, expect, it } from "vitest";

import { CITED_MAX, type EventPayload } from "../contract.ts";
import type { StoredMessage } from "../store.ts";

import { mergedCitations, mergePayload, nextBaseKind } from "./mergeEvent.ts";

const known: EventPayload = {
	name: "Demo night",
	date: "2026-12-03",
	startTime: "18:30",
	endTime: "20:30",
	place: "J floor",
	eventKind: "new",
	dateAgreed: true,
	timeGuessed: false,
	atJfloorScore: 0.8,
};

function stored(id: string, sentAt: number): StoredMessage {
	return {
		id,
		sentAt,
		senderHash: "hash-a",
		senderName: "Ada Example",
		text: `text ${id}`,
		phoneKey: null,
		preview: null,
		quotedId: null,
		mentions: [],
	};
}

/** The kind a re-announcement goes out with, after a change was posted. */
function reannouncedKind(base: EventPayload["eventKind"]): string {
	return mergePayload(
		{ ...known, eventKind: "change" },
		base,
		{ agreed: false },
		{ eventKind: "new", atJfloorScore: 0.5 }
	).eventKind;
}

describe("mergePayload", () => {
	it("moves the date and keeps the known times when only the date changes", () => {
		const merged = mergePayload(
			known,
			"new",
			{ date: "2026-12-05", agreed: true },
			{ eventKind: "change", atJfloorScore: 0.5 }
		);
		expect(merged).toMatchObject({
			date: "2026-12-05",
			startTime: "18:30",
			endTime: "20:30",
			timeGuessed: false,
		});
	});

	it("keeps the known start and takes the new end when a date comes with an end only", () => {
		const merged = mergePayload(
			known,
			"new",
			{ date: "2026-12-03", endTime: "22:00", agreed: true },
			{ eventKind: "change", atJfloorScore: 0.5 }
		);
		expect(merged).toMatchObject({ startTime: "18:30", endTime: "22:00" });
	});

	it("keeps an agreed date against an unagreed one, unless the message is a change", () => {
		const draft = { date: "2026-12-09", agreed: false };
		const repeated = mergePayload(known, "new", draft, {
			eventKind: "new",
			atJfloorScore: 0.5,
		});
		const changed = mergePayload(known, "new", draft, {
			eventKind: "change",
			atJfloorScore: 0.5,
		});
		expect(repeated).toMatchObject({
			date: "2026-12-03",
			dateAgreed: true,
		});
		expect(changed).toMatchObject({
			date: "2026-12-09",
			dateAgreed: false,
		});
	});

	it("keeps the higher at-J-floor score", () => {
		const lower = mergePayload(
			known,
			"new",
			{ agreed: false },
			{ eventKind: "new", atJfloorScore: 0.1 }
		);
		const higher = mergePayload(
			known,
			"new",
			{ agreed: false },
			{ eventKind: "new", atJfloorScore: 0.95 }
		);
		expect(lower.atJfloorScore).toBeCloseTo(0.8);
		expect(higher.atJfloorScore).toBeCloseTo(0.95);
	});

	it("sends a follow-up's change or cancel as is", () => {
		for (const base of ["new", "change", "cancel"] as const) {
			for (const incoming of ["change", "cancel"] as const) {
				const merged = mergePayload(
					known,
					base,
					{ agreed: false },
					{ eventKind: incoming, atJfloorScore: 0.5 }
				);
				expect(merged.eventKind).toBe(incoming);
			}
		}
	});

	it("sends a re-announcement with the base kind, and one after a cancel as a change", () => {
		expect(reannouncedKind("new")).toBe("new");
		expect(reannouncedKind("change")).toBe("change");
		expect(reannouncedKind("cancel")).toBe("change");
	});
});

describe("nextBaseKind", () => {
	it("starts with the first message's kind", () => {
		expect(nextBaseKind(undefined, "new")).toBe("new");
		expect(nextBaseKind(undefined, "change")).toBe("change");
		expect(nextBaseKind(undefined, "cancel")).toBe("cancel");
	});

	it("keeps the base through a change, takes a cancel and a re-announcement", () => {
		expect(nextBaseKind("new", "change")).toBe("new");
		expect(nextBaseKind("cancel", "change")).toBe("cancel");
		expect(nextBaseKind("new", "cancel")).toBe("cancel");
		expect(nextBaseKind("cancel", "new")).toBe("new");
		expect(nextBaseKind("new", "new")).toBe("new");
		expect(nextBaseKind("change", "new")).toBe("change");
	});
});

describe("mergedCitations", () => {
	it("keeps only the newest cited messages, oldest first", () => {
		const older = Array.from({ length: CITED_MAX + 5 }, (_, index) =>
			stored(`old-${index}`, index)
		);
		const latest = stored("latest", CITED_MAX + 5);
		const cited = mergedCitations(
			older.map((message) => message.id),
			latest,
			(ids) => older.filter((message) => ids.includes(message.id))
		);
		expect(cited).toHaveLength(CITED_MAX);
		expect(cited[0]?.messageId).toBe("old-6");
		expect(cited.at(-1)?.messageId).toBe("latest");
	});
});
