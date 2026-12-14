import type { TestConvex } from "convex-test";
import { describe, expect, it } from "vitest";

import { asBackend } from "../../../test-stubs/heldCardTesting.ts";
import schema from "../../schema.ts";
import { commandEntry } from "../commandRegistry.ts";
import { heldCardOf, type HeldCardSpec } from "../heldCard.ts";

import { PERK_CARD_SPECS } from "./perks.ts";

type Backend = TestConvex<typeof schema>;

const T0 = Date.UTC(2026, 11, 12, 9, 0, 0);

function specFor(command: string): HeldCardSpec {
	return PERK_CARD_SPECS[command] ?? {};
}

async function seedPerk(backend: Backend, validUntil?: string) {
	return backend.run((context) =>
		context.db.insert("perks", {
			partner: "Example Cloud",
			title: "Ten percent off hosting",
			terms: "Ten percent off the first year.",
			category: "cloud",
			createdAt: T0,
			...(validUntil === undefined ? {} : { validUntil }),
		})
	);
}

async function seedPerson(backend: Backend) {
	return backend.run((context) =>
		context.db.insert("people", {
			email: "member@example.com",
			firstName: "Ada",
			lastName: "Lovelace",
			tier: "board",
			stage: "active",
			stageSince: T0,
		})
	);
}

describe("PERK_CARD_SPECS: perks.create", () => {
	it("holds every passed field as a create, with no before values", async () => {
		const backend = asBackend();
		const contactId = await seedPerson(backend);
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				commandEntry("perks.create")!,
				{
					partner: "Example Cloud",
					title: "Ten percent off hosting",
					terms: "Ten percent off the first year.",
					category: "cloud",
					contactId: String(contactId),
					approvalId: "dropped",
				},
				specFor("perks.create")
			)
		);
		expect(card.isCreate).toBe(true);
		const [record] = card.records;
		expect(record.values).toMatchObject({
			partner: "Example Cloud",
			category: "cloud",
			terms: "Ten percent off the first year.",
		});
		expect(record.values).not.toHaveProperty("approvalId");
		expect(record.before).toEqual({});
		expect(record.fields).toEqual(
			expect.arrayContaining([
				"partner",
				"category",
				"terms",
				"contactId",
			])
		);
	});
});

describe("PERK_CARD_SPECS: perks.delete", () => {
	it("shows the end date the perk holds, and no other field", async () => {
		const backend = asBackend();
		const perkId = await seedPerk(backend, "2026-12-31");
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				commandEntry("perks.delete")!,
				{ perkId: String(perkId) },
				specFor("perks.delete")
			)
		);
		expect(card).toEqual({
			isCreate: false,
			records: [
				{
					values: {
						validUntil: "2026-12-31",
					},
					before: {},
					fields: ["validUntil"],
					names: {},
				},
			],
		});
	});

	it("omits the end date from the values when the perk never expires", async () => {
		const backend = asBackend();
		const perkId = await seedPerk(backend);
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				commandEntry("perks.delete")!,
				{ perkId: String(perkId) },
				specFor("perks.delete")
			)
		);
		expect(card.records[0].values).toEqual({});
		expect(card.records[0].fields).toEqual(["validUntil"]);
	});
});
