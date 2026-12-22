import type { TestConvex } from "convex-test";
import { describe, expect, it } from "vitest";

import { asBackend } from "../../../test-stubs/heldCardTesting.ts";
import schema from "../../schema.ts";
import { commandEntry } from "../commandRegistry.ts";
import { heldCardOf } from "../heldCard.ts";

import { SUGGESTION_CARD_SPECS } from "./suggestions.ts";

type Backend = TestConvex<typeof schema>;

const T0 = Date.UTC(2026, 11, 12, 9, 0, 0);

async function seedSuggestion(backend: Backend) {
	return backend.run((context) =>
		context.db.insert("chatSuggestions", {
			sourceKey: "chat:message-1",
			kind: "congrats",
			status: "approved",
			payload: {
				kind: "congrats",
				congrats: {
					founderName: "Ada",
					quote: "Shipped the first release.",
					milestoneType: "First release",
				},
			},
			citedMessages: [],
			confidence: 0.9,
			firstSeenAt: T0,
		})
	);
}

describe("SUGGESTION_CARD_SPECS", () => {
	it("gives suggestions.remove a summary of its kind", () => {
		expect(SUGGESTION_CARD_SPECS).toEqual({
			"suggestions.approve": {},
			"suggestions.remove": { summary: ["kind"] },
		});
	});
});

describe("heldCardOf: suggestions.remove", () => {
	it("holds the kind of the suggestion and no before value", async () => {
		const backend = asBackend();
		const id = await seedSuggestion(backend);
		const entry = commandEntry("suggestions.remove");
		expect(entry).toBeDefined();
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				entry!,
				{ id: String(id) },
				SUGGESTION_CARD_SPECS["suggestions.remove"]
			)
		);
		expect(card).toEqual({
			isCreate: false,
			records: [
				{
					values: { kind: "congrats" },
					before: {},
					fields: ["kind"],
					names: {},
				},
			],
		});
	});

	it("holds an empty record for a suggestion that is gone", async () => {
		const backend = asBackend();
		const id = await seedSuggestion(backend);
		await backend.run((context) => context.db.delete(id));
		const entry = commandEntry("suggestions.remove");
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				entry!,
				{ id: String(id) },
				SUGGESTION_CARD_SPECS["suggestions.remove"]
			)
		);
		expect(card).toEqual({
			isCreate: false,
			records: [{ values: {}, before: {}, fields: [], names: {} }],
		});
	});
});
