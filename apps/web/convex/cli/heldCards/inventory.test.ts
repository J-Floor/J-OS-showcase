import type { TestConvex } from "convex-test";
import { describe, expect, it } from "vitest";

import { asBackend, entryOf } from "../../../test-stubs/heldCardTesting.ts";
import schema from "../../schema.ts";
import { heldCardOf } from "../heldCard.ts";

import { INVENTORY_CARD_SPECS } from "./inventory.ts";

type Backend = TestConvex<typeof schema>;

async function seedInventory(backend: Backend) {
	return backend.run(async (context) => {
		const categoryId = await context.db.insert("itemCategories", {
			name: "Furniture",
			description: "Chairs and tables",
		});
		const typeId = await context.db.insert("itemTypes", {
			name: "Chair",
			description: "Stacking chair",
			categoryId,
		});
		const itemId = await context.db.insert("items", {
			typeId,
			assetTag: "JF-0001",
			description: "Blue, lost lid",
		});
		return { categoryId, typeId, itemId };
	});
}

describe("INVENTORY_CARD_SPECS with the manifest entries", () => {
	it("a remove-item card holds only the item's type", async () => {
		const backend: Backend = asBackend();
		const { itemId, typeId } = await seedInventory(backend);
		const entry = entryOf("inventory.remove-item");
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				entry,
				{ id: String(itemId) },
				INVENTORY_CARD_SPECS["inventory.remove-item"]
			)
		);
		expect(card.records).toHaveLength(1);
		expect(card.records[0].values).toEqual({ typeId });
		expect(card.records[0].before).toEqual({});
		expect(card.records[0].fields).toEqual(["typeId"]);
		expect(card.records[0].names).toEqual({ [String(typeId)]: "Chair" });
	});

	it("a remove-item-type card holds only the type's category", async () => {
		const backend: Backend = asBackend();
		const { typeId, categoryId } = await seedInventory(backend);
		const entry = entryOf("inventory.remove-item-type");
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				entry,
				{ id: String(typeId) },
				INVENTORY_CARD_SPECS["inventory.remove-item-type"]
			)
		);
		expect(card.records[0].values).toEqual({ categoryId });
		expect(card.records[0].fields).toEqual(["categoryId"]);
		expect(card.records[0].names).toEqual({
			[String(categoryId)]: "Furniture",
		});
	});

	it("a remove-category card holds only the category's name", async () => {
		const backend: Backend = asBackend();
		const { categoryId } = await seedInventory(backend);
		const entry = entryOf("inventory.remove-category");
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				entry,
				{ id: String(categoryId) },
				INVENTORY_CARD_SPECS["inventory.remove-category"]
			)
		);
		expect(card.records[0].values).toEqual({ name: "Furniture" });
		expect(card.records[0].fields).toEqual(["name"]);
		expect(card.records[0].names).toEqual({});
	});
});
