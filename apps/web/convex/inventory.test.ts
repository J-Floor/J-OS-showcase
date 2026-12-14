import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { activityRows } from "../test-stubs/activityRows.ts";
import { someoneIn } from "../test-stubs/someoneIn.ts";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

async function seedCategory(
	board: ReturnType<ReturnType<typeof convexTest>["withIdentity"]>,
	name = "Furniture"
): Promise<Id<"itemCategories">> {
	return board.mutation(api.inventory.createCategory, { name });
}

async function seedType(
	board: ReturnType<ReturnType<typeof convexTest>["withIdentity"]>,
	categoryId: Id<"itemCategories">,
	name = "Chair"
): Promise<Id<"itemTypes">> {
	return board.mutation(api.inventory.createItemType, {
		name,
		categoryId: categoryId,
	});
}

describe("auth", () => {
	it("rejects a member on every inventory query and mutation", async () => {
		const backend = convexTest(schema, modules);
		const asMember = await someoneIn("member").signsInTo(backend);
		await expect(
			asMember.query(api.inventory.listCategories, {})
		).toBeRefusedAs("Forbidden");
		await expect(
			asMember.query(api.inventory.listItemTypes, {})
		).toBeRefusedAs("Forbidden");
		await expect(asMember.query(api.inventory.listItems, {})).toBeRefusedAs(
			"Forbidden"
		);
		await expect(
			asMember.query(api.inventory.getItemByAssetTag, {
				assetTag: "A00001",
			})
		).toBeRefusedAs("Forbidden");
		await expect(
			asMember.mutation(api.inventory.createCategory, { name: "X" })
		).toBeRefusedAs("Forbidden");
	});

	it("rejects a member on the sheet list queries", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const asMember = await someoneIn("member").signsInTo(backend);
		const categoryId = await seedCategory(board);
		const typeId = await seedType(board, categoryId);
		await expect(
			asMember.query(api.inventory.listItemTypesByCategory, {
				categoryId: categoryId,
			})
		).toBeRefusedAs("Forbidden");
		await expect(
			asMember.query(api.inventory.listItemsByType, {
				typeId: typeId,
			})
		).toBeRefusedAs("Forbidden");
	});
});

describe("categories", () => {
	it("creates, lists, updates, and deletes a category", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await board.mutation(api.inventory.createCategory, {
			name: "  Kitchen  ",
			description: "  Shared appliances  ",
		});
		const listed = await board.query(api.inventory.listCategories, {});
		expect(listed).toHaveLength(1);
		expect(listed[0]).toMatchObject({
			_id: id,
			name: "Kitchen",
			description: "Shared appliances",
		});

		await board.mutation(api.inventory.updateCategory, {
			id,
			name: "Pantry",
			description: "",
		});
		const after = await board.query(api.inventory.listCategories, {});
		expect(after[0]).toMatchObject({ name: "Pantry" });
		expect(after[0].description).toBeUndefined();

		await board.mutation(api.inventory.removeCategory, { id });
		expect(await board.query(api.inventory.listCategories, {})).toEqual([]);
	});

	it("rejects a blank name and a duplicate name", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		await expect(
			board.mutation(api.inventory.createCategory, { name: "   " })
		).toBeRefusedAs("NameRequired");
		await board.mutation(api.inventory.createCategory, { name: "IT" });
		await expect(
			board.mutation(api.inventory.createCategory, { name: "IT" })
		).toBeRefusedAs("CategoryNameTaken");
	});

	it("lists only the item types that belong to the given category", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const av = await seedCategory(board, "AV");
		const it = await seedCategory(board, "IT");
		await seedType(board, av, "Projector");
		await seedType(board, it, "Router");
		await seedType(board, it, "Cable");

		const avTypes = await board.query(
			api.inventory.listItemTypesByCategory,
			{ categoryId: av }
		);
		expect(avTypes).toEqual([
			expect.objectContaining({ name: "Projector" }),
		]);

		const itTypes = await board.query(
			api.inventory.listItemTypesByCategory,
			{ categoryId: it }
		);
		expect(itTypes.map((row) => row.name)).toEqual(["Cable", "Router"]);
	});

	it("returns an empty list for a category with no item types", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const categoryId = await seedCategory(board);
		expect(
			await board.query(api.inventory.listItemTypesByCategory, {
				categoryId: categoryId,
			})
		).toEqual([]);
	});

	it("refuses to delete a category that still has item types", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const categoryId = await seedCategory(board);
		await seedType(board, categoryId);
		await expect(
			board.mutation(api.inventory.removeCategory, { id: categoryId })
		).toBeRefusedAs("CategoryNotEmpty");
	});

	it("still blocks the delete once item types outnumber the guard's probe", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const categoryId = await seedCategory(board);
		// More children than the guard probes: the existence check reads with
		// `.take()`, not `.collect()`, so this must still block the delete
		// without reading the whole table.
		for (let index = 0; index < 21; index++) {
			await seedType(board, categoryId, `Type ${String(index)}`);
		}
		await expect(
			board.mutation(api.inventory.removeCategory, { id: categoryId })
		).toBeRefusedAs("CategoryNotEmpty");
	});
});

describe("item types", () => {
	it("creates with a denormalized category name and updates", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const categoryId = await seedCategory(board, "AV");
		const id = await board.mutation(api.inventory.createItemType, {
			name: "Projector",
			categoryId: categoryId,
			description: "HDMI",
		});
		const listed = await board.query(api.inventory.listItemTypes, {});
		expect(listed).toHaveLength(1);
		expect(listed[0]).toMatchObject({
			_id: id,
			name: "Projector",
			categoryName: "AV",
			description: "HDMI",
		});

		const other = await seedCategory(board, "IT");
		await board.mutation(api.inventory.updateItemType, {
			id,
			name: "Beamer",
			categoryId: other,
			description: null,
		});
		const after = await board.query(api.inventory.listItemTypes, {});
		expect(after[0]).toMatchObject({
			name: "Beamer",
			categoryName: "IT",
		});
		expect(after[0].description).toBeUndefined();
	});

	it("rejects a duplicate name inside the same category, allows it in another", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const av = await seedCategory(board, "AV");
		const it = await seedCategory(board, "IT");
		await board.mutation(api.inventory.createItemType, {
			name: "Cable",
			categoryId: av,
		});
		await expect(
			board.mutation(api.inventory.createItemType, {
				name: "Cable",
				categoryId: av,
			})
		).toBeRefusedAs("ItemTypeNameTaken");
		await expect(
			board.mutation(api.inventory.createItemType, {
				name: "Cable",
				categoryId: it,
			})
		).resolves.toBeTypeOf("string");
	});

	it("refuses to delete a type that still has items", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const categoryId = await seedCategory(board);
		const typeId = await seedType(board, categoryId);
		await board.mutation(api.inventory.createItem, {
			typeId: typeId,
			assetTag: "A00001",
		});
		await expect(
			board.mutation(api.inventory.removeItemType, { id: typeId })
		).toBeRefusedAs("ItemTypeNotEmpty");
	});

	it("still blocks the delete once items outnumber the guard's probe", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const categoryId = await seedCategory(board);
		const typeId = await seedType(board, categoryId);
		// More children than the guard probes: it reads with `.take()`.
		for (let index = 0; index < 21; index++) {
			await board.mutation(api.inventory.createItem, {
				typeId: typeId,
				assetTag: `A${String(index).padStart(5, "0")}`,
			});
		}
		await expect(
			board.mutation(api.inventory.removeItemType, { id: typeId })
		).toBeRefusedAs("ItemTypeNotEmpty");
	});
});

describe("items", () => {
	it("creates with denormalized type and category names", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const categoryId = await seedCategory(board, "Furniture");
		const typeId = await seedType(board, categoryId, "Chair");
		const id = await board.mutation(api.inventory.createItem, {
			typeId: typeId,
			assetTag: " a00001 ",
			description: "Red",
		});
		const listed = await board.query(api.inventory.listItems, {});
		expect(listed).toHaveLength(1);
		expect(listed[0]).toMatchObject({
			_id: id,
			assetTag: "A00001",
			typeName: "Chair",
			categoryId,
			categoryName: "Furniture",
			description: "Red",
		});
	});

	it("rejects a malformed tag and a duplicate tag", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const typeId = await seedType(board, await seedCategory(board));
		await expect(
			board.mutation(api.inventory.createItem, {
				typeId: typeId,
				assetTag: "nope",
			})
		).toBeRefusedAs("InvalidAssetTag");
		await board.mutation(api.inventory.createItem, {
			typeId: typeId,
			assetTag: "B00001",
		});
		await expect(
			board.mutation(api.inventory.createItem, {
				typeId: typeId,
				assetTag: "B00001",
			})
		).toBeRefusedAs("AssetTagTaken");
	});

	it("updates the type and tag, then deletes the item", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const furniture = await seedCategory(board, "Furniture");
		const chair = await seedType(board, furniture, "Chair");
		const table = await seedType(board, furniture, "Table");
		const id = await board.mutation(api.inventory.createItem, {
			typeId: chair,
			assetTag: "C00001",
		});
		await board.mutation(api.inventory.updateItem, {
			id,
			typeId: table,
			assetTag: "C00002",
			description: "Oak",
		});
		const listed = await board.query(api.inventory.listItems, {});
		expect(listed[0]).toMatchObject({
			typeName: "Table",
			assetTag: "C00002",
			description: "Oak",
		});
		await board.mutation(api.inventory.removeItem, { id });
		expect(await board.query(api.inventory.listItems, {})).toEqual([]);
	});

	it("looks up an item by asset tag, including trimmed lowercase input", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const categoryId = await seedCategory(board, "Furniture");
		const typeId = await seedType(board, categoryId, "Chair");
		const id = await board.mutation(api.inventory.createItem, {
			typeId: typeId,
			assetTag: "A00001",
		});
		const found = await board.query(api.inventory.getItemByAssetTag, {
			assetTag: " a00001 ",
		});
		expect(found).toMatchObject({
			_id: id,
			assetTag: "A00001",
			typeName: "Chair",
			categoryId,
			categoryName: "Furniture",
		});
	});

	it("lists only the items that belong to the given type", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const furniture = await seedCategory(board, "Furniture");
		const chair = await seedType(board, furniture, "Chair");
		const table = await seedType(board, furniture, "Table");
		await board.mutation(api.inventory.createItem, {
			typeId: chair,
			assetTag: "A00002",
		});
		await board.mutation(api.inventory.createItem, {
			typeId: chair,
			assetTag: "A00001",
		});
		await board.mutation(api.inventory.createItem, {
			typeId: table,
			assetTag: "B00001",
		});

		const chairItems = await board.query(api.inventory.listItemsByType, {
			typeId: chair,
		});
		expect(chairItems.map((row) => row.assetTag)).toEqual([
			"A00001",
			"A00002",
		]);

		const tableItems = await board.query(api.inventory.listItemsByType, {
			typeId: table,
		});
		expect(tableItems.map((row) => row.assetTag)).toEqual(["B00001"]);
	});

	it("returns an empty list for a type with no items", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const typeId = await seedType(board, await seedCategory(board));
		expect(
			await board.query(api.inventory.listItemsByType, {
				typeId: typeId,
			})
		).toEqual([]);
	});

	it("returns null for an unused tag and rejects a malformed one", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		expect(
			await board.query(api.inventory.getItemByAssetTag, {
				assetTag: "Z00099",
			})
		).toBeNull();
		await expect(
			board.query(api.inventory.getItemByAssetTag, {
				assetTag: "nope",
			})
		).toBeRefusedAs("InvalidAssetTag");
	});
});

describe("activity log", () => {
	it("logs a category create, update and remove, one row each", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const actorId = board.id;
		const id = await board.mutation(api.inventory.createCategory, {
			name: "Kitchen",
			description: "Shared appliances",
		});
		const createdRows = await activityRows(backend);
		expect(createdRows).toHaveLength(1);
		expect(createdRows[0]).not.toHaveProperty("personId");
		expect(createdRows[0]).not.toHaveProperty("related");
		expect(createdRows).toEqual([
			expect.objectContaining({
				kind: "inventory.category_created",
				actor: "person",
				actorId,
				entity: `itemCategories:${id}`,
				label: "Kitchen",
				details: { type: "none" },
			}),
		]);

		await board.mutation(api.inventory.updateCategory, {
			id,
			name: "Pantry",
			description: "",
		});
		const updated = await activityRows(backend);
		expect(updated).toHaveLength(2);
		expect(updated[1]).toMatchObject({
			kind: "inventory.category_updated",
			actorId,
			entity: `itemCategories:${id}`,
			label: "Pantry",
			details: { type: "fields", fields: ["name", "description"] },
		});

		await board.mutation(api.inventory.removeCategory, { id });
		const removed = await activityRows(backend);
		expect(removed).toHaveLength(3);
		expect(removed[2]).toMatchObject({
			kind: "inventory.category_removed",
			actorId,
			entity: `itemCategories:${id}`,
			label: "Pantry",
			details: { type: "none" },
		});
	});

	it("logs the name values of a type rename and nothing for a no-op update", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const categoryId = await seedCategory(board);
		const typeId = await seedType(board, categoryId, "Chair");
		const seeded = await activityRows(backend);
		expect(seeded).toHaveLength(2);
		expect(seeded[1]).not.toHaveProperty("personId");
		expect(seeded[1]).not.toHaveProperty("related");

		await board.mutation(api.inventory.updateItemType, {
			id: typeId,
			name: "Stool",
		});
		const renamed = await activityRows(backend);
		expect(renamed).toHaveLength(3);
		expect(renamed[2]).not.toHaveProperty("personId");
		expect(renamed[2]).not.toHaveProperty("related");
		expect(renamed[2]).toMatchObject({
			kind: "inventory.item_type_updated",
			entity: `itemTypes:${typeId}`,
			label: "Stool",
			details: {
				type: "fieldEdit",
				field: "name",
				before: "Chair",
				after: "Stool",
			},
		});

		await board.mutation(api.inventory.updateItemType, {
			id: typeId,
			name: "Stool",
		});
		expect(await activityRows(backend)).toHaveLength(3);
	});

	it("labels an item with its type name and printed asset tag, never its description", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const categoryId = await seedCategory(board);
		const chairId = await seedType(board, categoryId, "Chair");
		const tableId = await seedType(board, categoryId, "Table");
		const id = await board.mutation(api.inventory.createItem, {
			typeId: chairId,
			assetTag: "a00001",
			description: "Red, cracked leg",
		});
		const createdRows = await activityRows(backend);
		expect(createdRows).toHaveLength(4);
		const created = createdRows[3];
		expect(created).not.toHaveProperty("personId");
		expect(created).not.toHaveProperty("related");
		expect(created).toMatchObject({
			kind: "inventory.item_created",
			entity: `items:${id}`,
			label: "Chair A00001",
			details: { type: "none" },
		});
		expect(created.label).not.toContain("cracked");

		await board.mutation(api.inventory.updateItem, {
			id,
			typeId: tableId,
		});
		const movedRows = await activityRows(backend);
		expect(movedRows).toHaveLength(5);
		const moved = movedRows[4];
		expect(moved).toMatchObject({
			kind: "inventory.item_updated",
			entity: `items:${id}`,
			label: "Table A00001",
			details: { type: "fieldEdit", field: "typeId" },
		});
		expect(moved.details).not.toHaveProperty("before");

		await board.mutation(api.inventory.removeItem, { id });
		const removedRows = await activityRows(backend);
		expect(removedRows).toHaveLength(6);
		expect(removedRows[5]).not.toHaveProperty("personId");
		expect(removedRows[5]).not.toHaveProperty("related");
		expect(removedRows[5]).toMatchObject({
			kind: "inventory.item_removed",
			entity: `items:${id}`,
			label: "Table A00001",
			details: { type: "none" },
		});
	});

	it("logs no row when an item update changes nothing", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const categoryId = await seedCategory(board);
		const typeId = await seedType(board, categoryId, "Chair");
		const id = await board.mutation(api.inventory.createItem, {
			typeId: typeId,
			assetTag: "A00001",
		});
		const before = await activityRows(backend);
		await board.mutation(api.inventory.updateItem, {
			id,
			assetTag: "A00001",
			typeId: typeId,
		});
		expect(await activityRows(backend)).toHaveLength(before.length);
	});

	it("writes no activity row when a delete is refused", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const categoryId = await seedCategory(board);
		await seedType(board, categoryId, "Chair");
		const before = await activityRows(backend);
		await expect(
			board.mutation(api.inventory.removeCategory, { id: categoryId })
		).toBeRefusedAs("CategoryNotEmpty");
		expect(await activityRows(backend)).toHaveLength(before.length);
	});
});
