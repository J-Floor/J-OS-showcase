/* oxlint-disable eslint/max-lines -- categories, item types and items share the asset-tag and name-uniqueness checks and the removal guards; one file keeps those rules next to each write */
import { invariant } from "@j-os/result";
import { v } from "convex/values";
import { err, ok, type Result } from "neverthrow";

import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { entityKey } from "./lib/activity/entry.ts";
import { fieldChanges, updateDetails } from "./lib/activity/fieldEdits.ts";
import { logActivity } from "./lib/activity/log.ts";
import { parseAssetTag } from "./lib/assetTag.ts";
import type { DocPatch } from "./lib/docPatch.ts";
import type { InventoryError } from "./lib/errors/inventory.ts";
import { can } from "./lib/functions.ts";
import { refuse, unwrap } from "./lib/result.ts";
import { clearable, normalizeText, requiredText } from "./lib/validate.ts";

export type ItemTypeRow = Doc<"itemTypes"> & { categoryName: string };
export type ItemRow = Doc<"items"> & {
	typeName: string;
	categoryId: Id<"itemCategories">;
	categoryName: string;
};

function requireName(raw: string): Result<string, InventoryError> {
	return requiredText<InventoryError>(raw, { type: "NameRequired" });
}

type InventoryTable = "itemCategories" | "itemTypes" | "items";
/** The details of one `*_updated` row, or null when the patch changed
 *  nothing (then no row is logged). */
function inventoryUpdateDetails(
	table: InventoryTable,
	before: object,
	patch: object
): ReturnType<typeof updateDetails> | null {
	const changes = fieldChanges(table, before, patch);
	return changes.length === 0 ? null : updateDetails(changes);
}

/** An item's label as printed: the type's name and the asset tag. */
function itemLabel(type: Doc<"itemTypes">, assetTag: string): string {
	return `${type.name} ${assetTag}`;
}

// dry-ignore -- different table, index and error from assertAssetTagFree
async function assertCategoryNameFree(
	context: QueryCtx,
	name: string,
	except?: Id<"itemCategories">
): Promise<Result<void, InventoryError>> {
	const clash = await context.db
		.query("itemCategories")
		.withIndex("by_name", (range) => range.eq("name", name))
		.unique();
	return clash && clash._id !== except
		? err({ type: "CategoryNameTaken" })
		: ok();
}

async function assertTypeNameFree(
	context: QueryCtx,
	categoryId: Id<"itemCategories">,
	name: string,
	except?: Id<"itemTypes">
): Promise<Result<void, InventoryError>> {
	const clash = await context.db
		.query("itemTypes")
		.withIndex("by_category_and_name", (range) =>
			range.eq("categoryId", categoryId).eq("name", name)
		)
		.unique();
	return clash && clash._id !== except
		? err({ type: "ItemTypeNameTaken" })
		: ok();
}

async function assertAssetTagFree(
	context: QueryCtx,
	assetTag: string,
	except?: Id<"items">
): Promise<Result<void, InventoryError>> {
	const clash = await context.db
		.query("items")
		.withIndex("by_assetTag", (range) => range.eq("assetTag", assetTag))
		.unique();
	return clash && clash._id !== except
		? err({ type: "AssetTagTaken" })
		: ok();
}

const NOT_FOUND = {
	itemCategories: "Category not found.",
	itemTypes: "Item type not found.",
	items: "Item not found.",
} as const;

async function requireRow<TableName extends keyof typeof NOT_FOUND>(
	context: QueryCtx,
	table: TableName,
	id: Id<TableName>
): Promise<Doc<TableName>> {
	const row = await context.db.get(id);
	invariant(row, NOT_FOUND[table]);
	return row;
}

/* oxlint-disable eslint/id-length -- conventional comparator parameter names */
function byName<T extends { name: string }>(a: T, b: T): number {
	return a.name.localeCompare(b.name);
}
/* oxlint-enable eslint/id-length -- conventional comparator parameter names */

/** A sheet just lists what belongs to its parent — bound the read so a
 *  category/type with a huge number of children can't blow a query's read
 *  limit. */
const SHEET_LIST_CAP = 200;

/** A delete guard only needs to know whether any child exists. */
const DELETE_GUARD_PROBE = 1;

async function enrichItem(
	context: QueryCtx,
	row: Doc<"items">
): Promise<ItemRow | null> {
	const type = await context.db.get(row.typeId);
	if (!type) return null;
	const category = await context.db.get(type.categoryId);
	if (!category) return null;
	return {
		...row,
		typeName: type.name,
		categoryId: type.categoryId,
		categoryName: category.name,
	};
}

export const listCategories = can("view")
	.the("Inventory")
	.viaCli({
		command: "inventory.list-categories",
		entity: "item category",
		done: "listed",
		action: "list",
		target: "none",
		describe: "List every inventory category, sorted by name.",
		whenToUse:
			"Use when the board asks what equipment categories exist, or needs a category before creating an item type.",
		row: { label: "name" },
	})
	.asQuery({
		args: {},
		handler: async (context): Promise<Doc<"itemCategories">[]> => {
			const rows = await context.db.query("itemCategories").collect();
			return rows.sort(byName);
		},
	});

export const createCategory = can("manage")
	.the("Inventory")
	.viaCli({
		command: "inventory.create-category",
		entity: "item category",
		done: "created",
		action: "create",
		target: "result",
		describe: "Create an inventory category with a unique name.",
		whenToUse:
			"Use when the board, by a call, email or form, adds a new kind of equipment that no existing category covers.",
		approval: [],
		next: ["inventory.create-item-type"],
	})
	.asMutation({
		args: {
			name: v.string(),
			description: v.optional(v.string()),
		},
		handler: async (context, args): Promise<Id<"itemCategories">> => {
			const name = unwrap(requireName(args.name));
			unwrap(await assertCategoryNameFree(context, name));
			const description = normalizeText(args.description) ?? undefined;
			const id = await context.db.insert("itemCategories", {
				name,
				...(description !== undefined && { description }),
			});
			await logActivity(context, {
				kind: "inventory.category_created",
				actorId: context.viewer._id,
				entity: entityKey("itemCategories", id),
				label: name,
				details: { type: "none" },
			});
			return id;
		},
	});

export const updateCategory = can("manage")
	.the("Inventory")
	.viaCli({
		command: "inventory.update-category",
		entity: "item category",
		done: "updated",
		action: "update",
		target: "id",
		describe: "Rename an inventory category or change its description.",
		whenToUse:
			"Use when a category's name or description needs correcting so the list reads clearly.",
		approval: [],
	})
	.asMutation({
		args: {
			id: v.id("itemCategories"),
			name: v.optional(v.string()),
			description: clearable(v.string()),
		},
		handler: async (context, args): Promise<null> => {
			const before = await requireRow(context, "itemCategories", args.id);
			const patch: DocPatch<
				Pick<Doc<"itemCategories">, "name" | "description">
			> = {};
			if (args.name !== undefined) {
				const name = unwrap(requireName(args.name));
				unwrap(await assertCategoryNameFree(context, name, args.id));
				patch.name = name;
			}
			if (args.description !== undefined)
				patch.description =
					normalizeText(args.description) ?? undefined;
			await context.db.patch(args.id, patch);
			const details = inventoryUpdateDetails(
				"itemCategories",
				before,
				patch
			);
			if (details)
				await logActivity(context, {
					kind: "inventory.category_updated",
					actorId: context.viewer._id,
					entity: entityKey("itemCategories", args.id),
					label: patch.name ?? before.name,
					details,
				});
			return null;
		},
	});

export const removeCategory = can("manage")
	.the("Inventory")
	.viaCli({
		command: "inventory.remove-category",
		entity: "item category",
		done: "removed",
		action: "delete",
		target: "id",
		describe: "Delete an inventory category that has no item types.",
		whenToUse:
			"Use when the board retires an equipment category for good. J floor refuses while any item type is still filed under it.",
		approval: ["delete"],
		next: ["inventory.list-categories"],
	})
	.asMutation({
		args: { id: v.id("itemCategories") },
		handler: async (context, { id }): Promise<null> => {
			const before = await requireRow(context, "itemCategories", id);
			const types = await context.db
				.query("itemTypes")
				.withIndex("by_category", (range) => range.eq("categoryId", id))
				.take(DELETE_GUARD_PROBE);
			if (types.length > 0) refuse({ type: "CategoryNotEmpty" });
			await context.db.delete(id);
			await logActivity(context, {
				kind: "inventory.category_removed",
				actorId: context.viewer._id,
				entity: entityKey("itemCategories", id),
				label: before.name,
				details: { type: "none" },
			});
			return null;
		},
	});

export const listItemTypes = can("view")
	.the("Inventory")
	.viaCli({
		command: "inventory.list-item-types",
		entity: "item type",
		done: "listed",
		action: "list",
		target: "none",
		describe:
			"List every item type with its category name, sorted by name.",
		whenToUse:
			"Use when the board asks what kinds of equipment are recorded across all categories. For the types under one category, use inventory list-item-types-by-category.",
		row: { label: "name", facts: ["categoryName"] },
	})
	.asQuery({
		args: {},
		handler: async (context): Promise<ItemTypeRow[]> => {
			const rows = await context.db.query("itemTypes").collect();
			const out: ItemTypeRow[] = [];
			for (const row of rows) {
				const category = await context.db.get(row.categoryId);
				if (!category) continue;
				out.push({ ...row, categoryName: category.name });
			}
			return out.sort(byName);
		},
	});

export const listItemTypesByCategory = can("view")
	.the("Inventory")
	.viaCli({
		command: "inventory.list-item-types-by-category",
		entity: "item type",
		done: "listed",
		action: "list",
		target: "none",
		describe: "List the item types under one category, sorted by name.",
		whenToUse:
			"Use when the board asks what kinds of equipment sit in one category. For every type across all categories, use inventory list-item-types.",
		row: { label: "name" },
	})
	.asQuery({
		args: { categoryId: v.id("itemCategories") },
		handler: async (
			context,
			{ categoryId }
		): Promise<Pick<Doc<"itemTypes">, "_id" | "name">[]> => {
			const rows = await context.db
				.query("itemTypes")
				.withIndex("by_category", (range) =>
					range.eq("categoryId", categoryId)
				)
				.take(SHEET_LIST_CAP);
			return rows
				.map((row) => ({ _id: row._id, name: row.name }))
				.sort(byName);
		},
	});

export const createItemType = can("manage")
	.the("Inventory")
	.viaCli({
		command: "inventory.create-item-type",
		entity: "item type",
		done: "created",
		action: "create",
		target: "result",
		describe:
			"Create an item type under a category, with a name unique within that category.",
		whenToUse:
			"Use when a new kind of equipment, such as a model of laptop, is bought and its items should share one type name.",
		approval: [],
		next: ["inventory.create-item"],
	})
	.asMutation({
		args: {
			name: v.string(),
			categoryId: v.id("itemCategories"),
			description: v.optional(v.string()),
		},
		handler: async (context, args): Promise<Id<"itemTypes">> => {
			await requireRow(context, "itemCategories", args.categoryId);
			const name = unwrap(requireName(args.name));
			unwrap(await assertTypeNameFree(context, args.categoryId, name));
			const description = normalizeText(args.description) ?? undefined;
			const id = await context.db.insert("itemTypes", {
				name,
				categoryId: args.categoryId,
				...(description !== undefined && { description }),
			});
			await logActivity(context, {
				kind: "inventory.item_type_created",
				actorId: context.viewer._id,
				entity: entityKey("itemTypes", id),
				label: name,
				details: { type: "none" },
			});
			return id;
		},
	});

/** Validates a type's new name and category against its current row and
 *  returns the pair the row ends with. A name clash inside the category
 *  refuses the write. */
async function checkTypeName(
	context: QueryCtx,
	id: Id<"itemTypes">,
	existing: Doc<"itemTypes">,
	args: { name?: string; categoryId?: Id<"itemCategories"> }
): Promise<{ name: string; categoryId: Id<"itemCategories"> }> {
	const categoryId = args.categoryId ?? existing.categoryId;
	if (args.categoryId !== undefined)
		await requireRow(context, "itemCategories", args.categoryId);
	const name =
		args.name === undefined
			? existing.name
			: unwrap(requireName(args.name));
	if (name !== existing.name || categoryId !== existing.categoryId)
		unwrap(await assertTypeNameFree(context, categoryId, name, id));
	return { name, categoryId };
}

export const updateItemType = can("manage")
	.the("Inventory")
	.viaCli({
		command: "inventory.update-item-type",
		entity: "item type",
		done: "updated",
		action: "update",
		target: "id",
		describe:
			"Rename an item type, move it to another category or change its description.",
		whenToUse:
			"Use when an item type's name, category or description needs correcting. To retire an empty type, use inventory remove-item-type.",
		approval: [],
	})
	.asMutation({
		args: {
			id: v.id("itemTypes"),
			name: v.optional(v.string()),
			categoryId: v.optional(v.id("itemCategories")),
			description: clearable(v.string()),
		},
		handler: async (context, args): Promise<null> => {
			const existing = await requireRow(context, "itemTypes", args.id);
			const { name, categoryId } = await checkTypeName(
				context,
				args.id,
				existing,
				args
			);
			const patch: DocPatch<
				Pick<Doc<"itemTypes">, "name" | "categoryId" | "description">
			> = {};
			if (args.name !== undefined) patch.name = name;
			if (args.categoryId !== undefined) patch.categoryId = categoryId;
			if (args.description !== undefined)
				patch.description =
					normalizeText(args.description) ?? undefined;
			await context.db.patch(args.id, patch);
			const details = inventoryUpdateDetails(
				"itemTypes",
				existing,
				patch
			);
			if (details)
				await logActivity(context, {
					kind: "inventory.item_type_updated",
					actorId: context.viewer._id,
					entity: entityKey("itemTypes", args.id),
					label: name,
					details,
				});
			return null;
		},
	});

export const removeItemType = can("manage")
	.the("Inventory")
	.viaCli({
		command: "inventory.remove-item-type",
		entity: "item type",
		done: "removed",
		action: "delete",
		target: "id",
		describe: "Delete an item type that no item uses.",
		whenToUse:
			"Use when the board retires a kind of equipment and no items still belong to it. J floor refuses while items of that type remain.",
		approval: ["delete"],
		next: ["inventory.list-item-types"],
	})
	.asMutation({
		args: { id: v.id("itemTypes") },
		handler: async (context, { id }): Promise<null> => {
			const before = await requireRow(context, "itemTypes", id);
			const items = await context.db
				.query("items")
				.withIndex("by_type", (range) => range.eq("typeId", id))
				.take(DELETE_GUARD_PROBE);
			if (items.length > 0) refuse({ type: "ItemTypeNotEmpty" });
			await context.db.delete(id);
			await logActivity(context, {
				kind: "inventory.item_type_removed",
				actorId: context.viewer._id,
				entity: entityKey("itemTypes", id),
				label: before.name,
				details: { type: "none" },
			});
			return null;
		},
	});

export const listItems = can("view")
	.the("Inventory")
	.viaCli({
		command: "inventory.list-items",
		entity: "item",
		done: "listed",
		action: "list",
		target: "none",
		describe:
			"List every inventory item with its type and category, sorted by asset tag.",
		whenToUse:
			"Use when the board asks for the whole equipment list, for a stock check or an audit.",
		row: { label: "assetTag", facts: ["typeName", "categoryName"] },
	})
	.asQuery({
		args: {},
		handler: async (context): Promise<ItemRow[]> => {
			const rows = await context.db.query("items").collect();
			const out: ItemRow[] = [];
			for (const row of rows) {
				const enriched = await enrichItem(context, row);
				if (enriched) out.push(enriched);
			}
			// oxlint-disable-next-line eslint/id-length -- conventional comparator parameter names
			return out.sort((a, b) => a.assetTag.localeCompare(b.assetTag));
		},
	});

export const listItemsByType = can("view")
	.the("Inventory")
	.viaCli({
		command: "inventory.list-items-by-type",
		entity: "item",
		done: "listed",
		action: "list",
		target: "none",
		describe: "List the items of one item type, sorted by asset tag.",
		whenToUse:
			"Use when the board asks how many items of one kind the J floor holds, or which asset tags belong to it.",
		row: { label: "assetTag" },
	})
	.asQuery({
		args: { typeId: v.id("itemTypes") },
		handler: async (
			context,
			{ typeId }
		): Promise<Pick<Doc<"items">, "_id" | "assetTag">[]> => {
			const rows = await context.db
				.query("items")
				.withIndex("by_type", (range) => range.eq("typeId", typeId))
				.take(SHEET_LIST_CAP);
			return (
				rows
					.map((row) => ({ _id: row._id, assetTag: row.assetTag }))
					// oxlint-disable-next-line eslint/id-length -- conventional comparator parameter names
					.sort((a, b) => a.assetTag.localeCompare(b.assetTag))
			);
		},
	});

export const getItemByAssetTag = can("view")
	.the("Inventory")
	.viaCli({
		command: "inventory.get-item-by-asset-tag",
		entity: "item",
		done: "shown",
		action: "show",
		target: "none",
		describe:
			"Find the inventory item with a given asset tag, with its type and category.",
		whenToUse:
			"Use when someone reads an asset tag off a piece of equipment, from a photo, a message or a call, and the board needs to know what it is.",
	})
	.asQuery({
		args: { assetTag: v.string() },
		handler: async (context, args): Promise<ItemRow | null> => {
			const assetTag = unwrap(parseAssetTag(args.assetTag));
			const row = await context.db
				.query("items")
				.withIndex("by_assetTag", (range) =>
					range.eq("assetTag", assetTag)
				)
				.unique();
			return row ? enrichItem(context, row) : null;
		},
	});

export const createItem = can("manage")
	.the("Inventory")
	.viaCli({
		command: "inventory.create-item",
		entity: "item",
		done: "created",
		action: "create",
		target: "result",
		describe:
			"Register one inventory item under an item type, by its asset tag.",
		whenToUse:
			"Use when a piece of equipment is bought or handed over and needs an asset tag so it can be found later. J floor refuses an asset tag already in use.",
		approval: [],
		next: ["inventory.get-item-by-asset-tag"],
	})
	.asMutation({
		args: {
			typeId: v.id("itemTypes"),
			assetTag: v.string(),
			description: v.optional(v.string()),
		},
		handler: async (context, args): Promise<Id<"items">> => {
			const type = await requireRow(context, "itemTypes", args.typeId);
			const assetTag = unwrap(parseAssetTag(args.assetTag));
			unwrap(await assertAssetTagFree(context, assetTag));
			const description = normalizeText(args.description) ?? undefined;
			const id = await context.db.insert("items", {
				typeId: args.typeId,
				assetTag,
				...(description !== undefined && { description }),
			});
			await logActivity(context, {
				kind: "inventory.item_created",
				actorId: context.viewer._id,
				entity: entityKey("items", id),
				label: itemLabel(type, assetTag),
				details: { type: "none" },
			});
			return id;
		},
	});

export const updateItem = can("manage")
	.the("Inventory")
	.viaCli({
		command: "inventory.update-item",
		entity: "item",
		done: "updated",
		action: "update",
		target: "id",
		describe: "Change an inventory item's type, asset tag or description.",
		whenToUse:
			"Use when an item moves to another item type, its asset tag is re-labelled, or its description needs correcting.",
		approval: [],
	})
	.asMutation({
		args: {
			id: v.id("items"),
			typeId: v.optional(v.id("itemTypes")),
			assetTag: v.optional(v.string()),
			description: clearable(v.string()),
		},
		handler: async (context, args): Promise<null> => {
			const before = await requireRow(context, "items", args.id);
			const newType =
				args.typeId === undefined
					? undefined
					: await requireRow(context, "itemTypes", args.typeId);
			const patch: DocPatch<
				Pick<Doc<"items">, "typeId" | "assetTag" | "description">
			> = {};
			if (args.typeId !== undefined) patch.typeId = args.typeId;
			if (args.assetTag !== undefined) {
				const assetTag = unwrap(parseAssetTag(args.assetTag));
				unwrap(await assertAssetTagFree(context, assetTag, args.id));
				patch.assetTag = assetTag;
			}
			if (args.description !== undefined)
				patch.description =
					normalizeText(args.description) ?? undefined;
			await context.db.patch(args.id, patch);
			const details = inventoryUpdateDetails("items", before, patch);
			if (details) {
				const type =
					newType ??
					(await requireRow(context, "itemTypes", before.typeId));
				await logActivity(context, {
					kind: "inventory.item_updated",
					actorId: context.viewer._id,
					entity: entityKey("items", args.id),
					label: itemLabel(type, patch.assetTag ?? before.assetTag),
					details,
				});
			}
			return null;
		},
	});

export const removeItem = can("manage")
	.the("Inventory")
	.viaCli({
		command: "inventory.remove-item",
		entity: "item",
		done: "removed",
		action: "delete",
		target: "id",
		describe: "Delete one inventory item.",
		whenToUse:
			"Use when a piece of equipment is lost, scrapped or given away and its asset tag should leave the inventory.",
		approval: ["delete"],
		next: ["inventory.list-items"],
	})
	.asMutation({
		args: { id: v.id("items") },
		handler: async (context, { id }): Promise<null> => {
			const before = await requireRow(context, "items", id);
			const type = await requireRow(context, "itemTypes", before.typeId);
			await context.db.delete(id);
			await logActivity(context, {
				kind: "inventory.item_removed",
				actorId: context.viewer._id,
				entity: entityKey("items", id),
				label: itemLabel(type, before.assetTag),
				details: { type: "none" },
			});
			return null;
		},
	});
