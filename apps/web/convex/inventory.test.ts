import { convexTest, type TestConvex } from "convex-test";
import { describe, expect, it } from "vitest";

import { activityRows } from "../test-stubs/activityRows.ts";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

const BOARD_EMAIL = "boss@example.com";
const MEMBER_EMAIL = "m@example.com";

async function seedBoard(backend: ReturnType<typeof convexTest>) {
	await backend.run(async (context) =>
		context.db.insert("people", {
			email: BOARD_EMAIL,
			firstName: "Boss",
			lastName: "",
			tier: "board",
			stage: "active",
			stageSince: Date.now(),
		})
	);
	return backend.withIdentity({ email: BOARD_EMAIL });
}

async function seedMember(backend: ReturnType<typeof convexTest>) {
	await backend.run(async (context) =>
		context.db.insert("people", {
			email: MEMBER_EMAIL,
			firstName: "M",
			lastName: "",
			tier: "member",
			stage: "active",
			stageSince: Date.now(),
		})
	);
	return backend.withIdentity({ email: MEMBER_EMAIL });
}

async function seedCategory(
	asBoard: ReturnType<ReturnType<typeof convexTest>["withIdentity"]>,
	name = "Furniture"
): Promise<Id<"itemCategories">> {
	return asBoard.mutation(api.inventory.createCategory, { name });
}

async function seedType(
	asBoard: ReturnType<ReturnType<typeof convexTest>["withIdentity"]>,
	categoryId: Id<"itemCategories">,
	name = "Chair"
): Promise<Id<"itemTypes">> {
	return asBoard.mutation(api.inventory.createItemType, {
		name,
		categoryId,
	});
}

describe("auth", () => {
	it("rejects a member on every inventory query and mutation", async () => {
		const backend = convexTest(schema, modules);
		const asMember = await seedMember(backend);
		await expect(
			asMember.query(api.inventory.listCategories, {})
		).rejects.toThrow(/Forbidden/);
		await expect(
			asMember.query(api.inventory.listItemTypes, {})
		).rejects.toThrow(/Forbidden/);
		await expect(
			asMember.query(api.inventory.listItems, {})
		).rejects.toThrow(/Forbidden/);
		await expect(
			asMember.query(api.inventory.getItemByAssetTag, {
				assetTag: "A00001",
			})
		).rejects.toThrow(/Forbidden/);
		await expect(
			asMember.mutation(api.inventory.createCategory, { name: "X" })
		).rejects.toThrow(/Forbidden/);
	});

	it("rejects a member on the sheet list queries", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedBoard(backend);
		const asMember = await seedMember(backend);
		const categoryId = await seedCategory(asBoard);
		const typeId = await seedType(asBoard, categoryId);
		await expect(
			asMember.query(api.inventory.listItemTypesByCategory, {
				categoryId,
			})
		).rejects.toThrow(/Forbidden/);
		await expect(
			asMember.query(api.inventory.listItemsByType, { typeId })
		).rejects.toThrow(/Forbidden/);
	});
});

describe("categories", () => {
	it("creates, lists, updates, and deletes a category", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedBoard(backend);
		const id = await asBoard.mutation(api.inventory.createCategory, {
			name: "  Kitchen  ",
			description: "  Shared appliances  ",
		});
		const listed = await asBoard.query(api.inventory.listCategories, {});
		expect(listed).toHaveLength(1);
		expect(listed[0]).toMatchObject({
			_id: id,
			name: "Kitchen",
			description: "Shared appliances",
		});

		await asBoard.mutation(api.inventory.updateCategory, {
			id,
			name: "Pantry",
			description: "",
		});
		const after = await asBoard.query(api.inventory.listCategories, {});
		expect(after[0]).toMatchObject({ name: "Pantry" });
		expect(after[0].description).toBeUndefined();

		await asBoard.mutation(api.inventory.removeCategory, { id });
		expect(await asBoard.query(api.inventory.listCategories, {})).toEqual(
			[]
		);
	});

	it("rejects a blank name and a duplicate name", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedBoard(backend);
		await expect(
			asBoard.mutation(api.inventory.createCategory, { name: "   " })
		).rejects.toThrow(/NameRequired/);
		await asBoard.mutation(api.inventory.createCategory, { name: "IT" });
		await expect(
			asBoard.mutation(api.inventory.createCategory, { name: "IT" })
		).rejects.toThrow(/CategoryNameTaken/);
	});

	it("lists only the item types that belong to the given category", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedBoard(backend);
		const av = await seedCategory(asBoard, "AV");
		const it = await seedCategory(asBoard, "IT");
		await seedType(asBoard, av, "Projector");
		await seedType(asBoard, it, "Router");
		await seedType(asBoard, it, "Cable");

		const avTypes = await asBoard.query(
			api.inventory.listItemTypesByCategory,
			{ categoryId: av }
		);
		expect(avTypes).toEqual([
			expect.objectContaining({ name: "Projector" }),
		]);

		const itTypes = await asBoard.query(
			api.inventory.listItemTypesByCategory,
			{ categoryId: it }
		);
		expect(itTypes.map((row) => row.name)).toEqual(["Cable", "Router"]);
	});

	it("returns an empty list for a category with no item types", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedBoard(backend);
		const categoryId = await seedCategory(asBoard);
		expect(
			await asBoard.query(api.inventory.listItemTypesByCategory, {
				categoryId,
			})
		).toEqual([]);
	});

	it("refuses to delete a category that still has item types", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedBoard(backend);
		const categoryId = await seedCategory(asBoard);
		await seedType(asBoard, categoryId);
		await expect(
			asBoard.mutation(api.inventory.removeCategory, { id: categoryId })
		).rejects.toThrow(/CategoryNotEmpty/);
	});

	it("still blocks the delete once item types outnumber the guard's probe", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedBoard(backend);
		const categoryId = await seedCategory(asBoard);
		// More children than the guard probes: the existence check reads with
		// `.take()`, not `.collect()`, so this must still block the delete
		// without reading the whole table.
		for (let index = 0; index < 21; index++) {
			await seedType(asBoard, categoryId, `Type ${String(index)}`);
		}
		await expect(
			asBoard.mutation(api.inventory.removeCategory, { id: categoryId })
		).rejects.toThrow(/CategoryNotEmpty/);
	});
});

describe("item types", () => {
	it("creates with a denormalized category name and updates", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedBoard(backend);
		const categoryId = await seedCategory(asBoard, "AV");
		const id = await asBoard.mutation(api.inventory.createItemType, {
			name: "Projector",
			categoryId,
			description: "HDMI",
		});
		const listed = await asBoard.query(api.inventory.listItemTypes, {});
		expect(listed).toHaveLength(1);
		expect(listed[0]).toMatchObject({
			_id: id,
			name: "Projector",
			categoryName: "AV",
			description: "HDMI",
		});

		const other = await seedCategory(asBoard, "IT");
		await asBoard.mutation(api.inventory.updateItemType, {
			id,
			name: "Beamer",
			categoryId: other,
			description: null,
		});
		const after = await asBoard.query(api.inventory.listItemTypes, {});
		expect(after[0]).toMatchObject({
			name: "Beamer",
			categoryName: "IT",
		});
		expect(after[0].description).toBeUndefined();
	});

	it("rejects a duplicate name inside the same category, allows it in another", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedBoard(backend);
		const av = await seedCategory(asBoard, "AV");
		const it = await seedCategory(asBoard, "IT");
		await asBoard.mutation(api.inventory.createItemType, {
			name: "Cable",
			categoryId: av,
		});
		await expect(
			asBoard.mutation(api.inventory.createItemType, {
				name: "Cable",
				categoryId: av,
			})
		).rejects.toThrow(/ItemTypeNameTaken/);
		await expect(
			asBoard.mutation(api.inventory.createItemType, {
				name: "Cable",
				categoryId: it,
			})
		).resolves.toBeTypeOf("string");
	});

	it("refuses to delete a type that still has items", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedBoard(backend);
		const categoryId = await seedCategory(asBoard);
		const typeId = await seedType(asBoard, categoryId);
		await asBoard.mutation(api.inventory.createItem, {
			typeId,
			assetTag: "A00001",
		});
		await expect(
			asBoard.mutation(api.inventory.removeItemType, { id: typeId })
		).rejects.toThrow(/ItemTypeNotEmpty/);
	});

	it("still blocks the delete once items outnumber the guard's probe", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedBoard(backend);
		const categoryId = await seedCategory(asBoard);
		const typeId = await seedType(asBoard, categoryId);
		// More children than the guard probes: it reads with `.take()`.
		for (let index = 0; index < 21; index++) {
			await asBoard.mutation(api.inventory.createItem, {
				typeId,
				assetTag: `A${String(index).padStart(5, "0")}`,
			});
		}
		await expect(
			asBoard.mutation(api.inventory.removeItemType, { id: typeId })
		).rejects.toThrow(/ItemTypeNotEmpty/);
	});
});

describe("items", () => {
	it("creates with denormalized type and category names", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedBoard(backend);
		const categoryId = await seedCategory(asBoard, "Furniture");
		const typeId = await seedType(asBoard, categoryId, "Chair");
		const id = await asBoard.mutation(api.inventory.createItem, {
			typeId,
			assetTag: " a00001 ",
			description: "Red",
		});
		const listed = await asBoard.query(api.inventory.listItems, {});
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
		const asBoard = await seedBoard(backend);
		const typeId = await seedType(asBoard, await seedCategory(asBoard));
		await expect(
			asBoard.mutation(api.inventory.createItem, {
				typeId,
				assetTag: "nope",
			})
		).rejects.toThrow(/InvalidAssetTag/);
		await asBoard.mutation(api.inventory.createItem, {
			typeId,
			assetTag: "B00001",
		});
		await expect(
			asBoard.mutation(api.inventory.createItem, {
				typeId,
				assetTag: "B00001",
			})
		).rejects.toThrow(/AssetTagTaken/);
	});

	it("updates the type and tag, then deletes the item", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedBoard(backend);
		const furniture = await seedCategory(asBoard, "Furniture");
		const chair = await seedType(asBoard, furniture, "Chair");
		const table = await seedType(asBoard, furniture, "Table");
		const id = await asBoard.mutation(api.inventory.createItem, {
			typeId: chair,
			assetTag: "C00001",
		});
		await asBoard.mutation(api.inventory.updateItem, {
			id,
			typeId: table,
			assetTag: "C00002",
			description: "Oak",
		});
		const listed = await asBoard.query(api.inventory.listItems, {});
		expect(listed[0]).toMatchObject({
			typeName: "Table",
			assetTag: "C00002",
			description: "Oak",
		});
		await asBoard.mutation(api.inventory.removeItem, { id });
		expect(await asBoard.query(api.inventory.listItems, {})).toEqual([]);
	});

	it("looks up an item by asset tag, including trimmed lowercase input", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedBoard(backend);
		const categoryId = await seedCategory(asBoard, "Furniture");
		const typeId = await seedType(asBoard, categoryId, "Chair");
		const id = await asBoard.mutation(api.inventory.createItem, {
			typeId,
			assetTag: "A00001",
		});
		const found = await asBoard.query(api.inventory.getItemByAssetTag, {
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
		const asBoard = await seedBoard(backend);
		const furniture = await seedCategory(asBoard, "Furniture");
		const chair = await seedType(asBoard, furniture, "Chair");
		const table = await seedType(asBoard, furniture, "Table");
		await asBoard.mutation(api.inventory.createItem, {
			typeId: chair,
			assetTag: "A00002",
		});
		await asBoard.mutation(api.inventory.createItem, {
			typeId: chair,
			assetTag: "A00001",
		});
		await asBoard.mutation(api.inventory.createItem, {
			typeId: table,
			assetTag: "B00001",
		});

		const chairItems = await asBoard.query(api.inventory.listItemsByType, {
			typeId: chair,
		});
		expect(chairItems.map((row) => row.assetTag)).toEqual([
			"A00001",
			"A00002",
		]);

		const tableItems = await asBoard.query(api.inventory.listItemsByType, {
			typeId: table,
		});
		expect(tableItems.map((row) => row.assetTag)).toEqual(["B00001"]);
	});

	it("returns an empty list for a type with no items", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedBoard(backend);
		const typeId = await seedType(asBoard, await seedCategory(asBoard));
		expect(
			await asBoard.query(api.inventory.listItemsByType, { typeId })
		).toEqual([]);
	});

	it("returns null for an unused tag and rejects a malformed one", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedBoard(backend);
		expect(
			await asBoard.query(api.inventory.getItemByAssetTag, {
				assetTag: "Z00099",
			})
		).toBeNull();
		await expect(
			asBoard.query(api.inventory.getItemByAssetTag, {
				assetTag: "nope",
			})
		).rejects.toThrow(/InvalidAssetTag/);
	});
});

async function boardPersonId(backend: TestConvex<typeof schema>) {
	return backend.run(async (context) => {
		const person = await context.db
			.query("people")
			.withIndex("by_email", (range) => range.eq("email", BOARD_EMAIL))
			.unique();
		return person?._id;
	});
}

describe("activity log", () => {
	it("logs a category create, update and remove, one row each", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedBoard(backend);
		const actorId = await boardPersonId(backend);
		const id = await asBoard.mutation(api.inventory.createCategory, {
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

		await asBoard.mutation(api.inventory.updateCategory, {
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

		await asBoard.mutation(api.inventory.removeCategory, { id });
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
		const asBoard = await seedBoard(backend);
		const categoryId = await seedCategory(asBoard);
		const typeId = await seedType(asBoard, categoryId, "Chair");
		const seeded = await activityRows(backend);
		expect(seeded).toHaveLength(2);
		expect(seeded[1]).not.toHaveProperty("personId");
		expect(seeded[1]).not.toHaveProperty("related");

		await asBoard.mutation(api.inventory.updateItemType, {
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

		await asBoard.mutation(api.inventory.updateItemType, {
			id: typeId,
			name: "Stool",
		});
		expect(await activityRows(backend)).toHaveLength(3);
	});

	it("labels an item with its type name and printed asset tag, never its description", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedBoard(backend);
		const categoryId = await seedCategory(asBoard);
		const chairId = await seedType(asBoard, categoryId, "Chair");
		const tableId = await seedType(asBoard, categoryId, "Table");
		const id = await asBoard.mutation(api.inventory.createItem, {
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

		await asBoard.mutation(api.inventory.updateItem, {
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

		await asBoard.mutation(api.inventory.removeItem, { id });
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
		const asBoard = await seedBoard(backend);
		const categoryId = await seedCategory(asBoard);
		const typeId = await seedType(asBoard, categoryId, "Chair");
		const id = await asBoard.mutation(api.inventory.createItem, {
			typeId,
			assetTag: "A00001",
		});
		const before = await activityRows(backend);
		await asBoard.mutation(api.inventory.updateItem, {
			id,
			assetTag: "A00001",
			typeId,
		});
		expect(await activityRows(backend)).toHaveLength(before.length);
	});

	it("writes no activity row when a delete is refused", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedBoard(backend);
		const categoryId = await seedCategory(asBoard);
		await seedType(asBoard, categoryId, "Chair");
		const before = await activityRows(backend);
		await expect(
			asBoard.mutation(api.inventory.removeCategory, { id: categoryId })
		).rejects.toThrow(/CategoryNotEmpty/);
		expect(await activityRows(backend)).toHaveLength(before.length);
	});
});
