import type { TestConvex } from "convex-test";
import { describe, expect, it } from "vitest";

import { asBackend } from "../../../test-stubs/heldCardTesting.ts";
import schema from "../../schema.ts";
import { commandEntry } from "../commandRegistry.ts";
import { heldCardOf, pageRecordsOf } from "../heldCard.ts";

import { EVENT_CARD_SPECS } from "./events.ts";

type Backend = TestConvex<typeof schema>;

const T0 = Date.UTC(2026, 11, 17, 16, 0, 0);
const T1 = Date.UTC(2026, 11, 17, 18, 0, 0);
const START = "2026-12-17T17:00:00+01:00[Europe/Zurich]";
const END = "2026-12-17T19:00:00+01:00[Europe/Zurich]";

/** Seeds an event and the person who created it; returns the event's id. */
async function seedEvent(backend: Backend): Promise<string> {
	return backend.run(async (context) => {
		const createdBy = await context.db.insert("people", {
			email: "member@example.com",
			firstName: "Ada",
			lastName: "Lovelace",
			tier: "board",
			stage: "active",
			stageSince: T0,
		});
		const eventId = await context.db.insert("events", {
			name: "Open House",
			startsAt: T0,
			endsAt: T1,
			startsAtLocal: START,
			endsAtLocal: END,
			createdBy,
			createdAt: T0,
		});
		return String(eventId);
	});
}

function updateEntry() {
	const entry = commandEntry("events.update");
	if (entry === undefined) throw new Error("events.update has no entry");
	return entry;
}

describe("events.update", () => {
	it("holds each passed arg as a value, and the document's differing value as before", async () => {
		const backend = asBackend();
		const eventId = await seedEvent(backend);
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				updateEntry(),
				{ eventId, name: "Open Studio", endsAtLocal: END },
				EVENT_CARD_SPECS["events.update"] ?? {}
			)
		);
		expect(card.isCreate).toBe(false);
		expect(card.records[0]?.values).toEqual({
			name: "Open Studio",
			endsAtLocal: END,
		});
		expect(card.records[0]?.before).toEqual({ name: "Open House" });
		expect(card.records[0]?.fields).toEqual(["name", "endsAtLocal"]);
	});
});

describe("events.delete", () => {
	it("shows only the start and end of the event it removes", async () => {
		const backend = asBackend();
		const eventId = await seedEvent(backend);
		const entry = commandEntry("events.delete");
		if (entry === undefined) throw new Error("events.delete has no entry");
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				entry,
				{ eventId },
				EVENT_CARD_SPECS["events.delete"] ?? {}
			)
		);
		expect(card.records[0]?.values).toEqual({
			startsAtLocal: START,
			endsAtLocal: END,
		});
		expect(card.records[0]?.before).toEqual({});
		expect(card.records[0]?.fields).toEqual([
			"startsAtLocal",
			"endsAtLocal",
		]);
	});
});

describe("events.create", () => {
	it("shows every passed field of a single create", async () => {
		const backend = asBackend();
		const entry = commandEntry("events.create");
		if (entry === undefined) throw new Error("events.create has no entry");
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				entry,
				{
					name: "CLI test evening",
					startsAtLocal: START,
					endsAtLocal: END,
				},
				EVENT_CARD_SPECS["events.create"] ?? {}
			)
		);
		expect(pageRecordsOf(card, 1)[0]?.fields).toBe("all");
		expect(card.records[0]?.values).toEqual({
			name: "CLI test evening",
			startsAtLocal: START,
			endsAtLocal: END,
		});
	});
});

describe("suggestions.approve-event", () => {
	it("holds the event fields the call passes, with no before: the suggestion holds none of them", async () => {
		const backend = asBackend();
		const suggestionId = await backend.run((context) =>
			context.db.insert("chatSuggestions", {
				sourceKey: "chat:1",
				kind: "event",
				status: "pending",
				payload: {
					kind: "event",
					event: {
						name: "Board dinner",
						eventKind: "new",
						dateAgreed: true,
						timeGuessed: false,
						atJfloorScore: 3,
					},
				},
				citedMessages: [],
				confidence: 0.9,
				firstSeenAt: T0,
			})
		);
		const entry = commandEntry("suggestions.approve-event");
		if (entry === undefined) throw new Error("approve-event has no entry");
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				entry,
				{
					id: String(suggestionId),
					name: "Board dinner",
					startsAtLocal: START,
					endsAtLocal: END,
					description: "Bring a dish",
				},
				EVENT_CARD_SPECS["suggestions.approve-event"] ?? {}
			)
		);
		expect(card.records[0]?.values).toEqual({
			name: "Board dinner",
			startsAtLocal: START,
			endsAtLocal: END,
			description: "Bring a dish",
		});
		expect(card.records[0]?.before).toEqual({});
		expect(card.records[0]?.fields).toEqual([
			"name",
			"startsAtLocal",
			"endsAtLocal",
			"description",
		]);
	});
});
