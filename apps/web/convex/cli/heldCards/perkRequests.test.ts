import type { TestConvex } from "convex-test";
import { describe, expect, it } from "vitest";

import { asBackend } from "../../../test-stubs/heldCardTesting.ts";
import schema from "../../schema.ts";
import { commandEntry } from "../commandRegistry.ts";
import { heldCardOf } from "../heldCard.ts";

import { PERK_REQUEST_CARD_SPECS } from "./perkRequests.ts";

type Backend = TestConvex<typeof schema>;

const T0 = Date.UTC(2026, 11, 12, 9, 0, 0);

async function seedRequest(backend: Backend) {
	return backend.run(async (context) => {
		const personId = await context.db.insert("people", {
			email: "member@example.com",
			firstName: "Ada",
			lastName: "Lovelace",
			tier: "board",
			stage: "active",
			stageSince: T0,
		});
		const perkId = await context.db.insert("perks", {
			partner: "Example Partner",
			title: "Coworking pass",
			terms: "Ten days a month.",
			category: "cloud",
			createdAt: T0,
		});
		const requestId = await context.db.insert("perkRequests", {
			perkId,
			personId,
			requestedAt: T0,
			status: "requested",
			statusAt: T0,
		});
		return { perkId, requestId };
	});
}

describe("PERK_REQUEST_CARD_SPECS", () => {
	it("a request is a create: the perk's name is named, the note is held", async () => {
		const backend = asBackend();
		const { perkId } = await seedRequest(backend);
		const entry = commandEntry("perks.request");
		if (entry === undefined) throw new Error("perks.request has no entry");
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				entry,
				{ perkId: String(perkId), note: "For the loft" },
				PERK_REQUEST_CARD_SPECS["perks.request"] ?? {}
			)
		);
		expect(card.isCreate).toBe(true);
		expect(card.records[0]?.values).toEqual({
			perkId: String(perkId),
			note: "For the loft",
		});
		expect(card.records[0]?.names).toEqual({
			[String(perkId)]: "Example Partner · Coworking pass",
		});
	});

	it("a decision holds the status it sets and the status it had", async () => {
		const backend = asBackend();
		const { requestId } = await seedRequest(backend);
		const entry = commandEntry("perks.decide");
		if (entry === undefined) throw new Error("perks.decide has no entry");
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				entry,
				{ requestId: String(requestId), status: "granted" },
				PERK_REQUEST_CARD_SPECS["perks.decide"] ?? {}
			)
		);
		expect(card.isCreate).toBe(false);
		expect(card.records[0]).toMatchObject({
			values: { status: "granted" },
			before: { status: "requested" },
			fields: ["status"],
			names: {},
		});
	});
});
