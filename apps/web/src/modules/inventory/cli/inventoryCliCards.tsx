// The CLI cards of the inventory held commands: a delete shows the one field that names what it
// removes, read-only, in the sheet's own rows. The rows come from the sheets; the card binds each
// field to the held record's value, so the approve page never loads a sheet's data.
import type { JSX } from "solid-js";

import type { Doc } from "../../../../convex/_generated/dataModel";
import type { PageCardRecord } from "../../../../convex/cli/heldCard.ts";
import {
	type CliCards,
	cliModeOf,
	valuesOf,
} from "../../../shared/entity/cardEntry.ts";
import { fixedField } from "../../../shared/entity/cardMode.tsx";
import {
	type CategoryField,
	CategoryRows,
} from "../sheets/CategoryFieldRows.tsx";
import { type ItemField, ItemRows } from "../sheets/ItemFieldRows.tsx";
import {
	type ItemTypeField,
	ItemTypeRows,
} from "../sheets/ItemTypeFieldRows.tsx";

/** The record's values as the item shape: the card reads its fields from it. */
function itemOf(record: PageCardRecord): Partial<Doc<"items">> {
	return valuesOf<Doc<"items">>(record);
}

/** The record's values as the item type shape: the card reads its fields from it. */
function itemTypeOf(record: PageCardRecord): Partial<Doc<"itemTypes">> {
	return valuesOf<Doc<"itemTypes">>(record);
}

/** The record's values as the category shape: the card reads its fields from it. */
function categoryOf(record: PageCardRecord): Partial<Doc<"itemCategories">> {
	return valuesOf<Doc<"itemCategories">>(record);
}

function ItemCliCard(props: { record: PageCardRecord }): JSX.Element {
	return (
		<ItemRows
			mode={cliModeOf<ItemField>(props.record)}
			names={props.record.names}
			assetTag={itemOf(props.record).assetTag ?? ""}
			typeId={fixedField(itemOf(props.record).typeId ?? null)}
			description={fixedField(itemOf(props.record).description ?? null)}
			locked={false}
		/>
	);
}

function ItemTypeCliCard(props: { record: PageCardRecord }): JSX.Element {
	return (
		<ItemTypeRows
			mode={cliModeOf<ItemTypeField>(props.record)}
			names={props.record.names}
			name={fixedField(itemTypeOf(props.record).name ?? "")}
			categoryId={fixedField(itemTypeOf(props.record).categoryId ?? null)}
			description={fixedField(
				itemTypeOf(props.record).description ?? null
			)}
			locked={false}
		/>
	);
}

function CategoryCliCard(props: { record: PageCardRecord }): JSX.Element {
	return (
		<CategoryRows
			mode={cliModeOf<CategoryField>(props.record)}
			name={fixedField(categoryOf(props.record).name ?? "")}
			description={fixedField(
				categoryOf(props.record).description ?? null
			)}
			locked={false}
		/>
	);
}

export const INVENTORY_CLI_CARDS: CliCards = {
	"inventory.remove-item": ItemCliCard,
	"inventory.remove-item-type": ItemTypeCliCard,
	"inventory.remove-category": CategoryCliCard,
};
