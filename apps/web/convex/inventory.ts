/* oxlint-disable eslint/max-lines -- one cohesive inventory module: categories, item types and items share the label and update helpers */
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
	.asQuery({
		args: {},
		handler: async (context): Promise<Doc<"itemCategories">[]> => {
			const rows = await context.db.query("itemCategories").collect();
			return rows.sort(byName);
		},
	});

export const createCategory = can("manage")
	.the("Inventory")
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
