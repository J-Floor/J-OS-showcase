import { Accordion, PropertyRow, Sheet } from "@j-os/design-system";
import {
	createEffect,
	createSignal,
	on,
	Show,
	type Accessor,
	type JSX,
} from "solid-js";

import type { Id } from "../../../../convex/_generated/dataModel";
import { parseAssetTag } from "../../../../convex/lib/assetTag.ts";
import { ActionButton } from "../../../shared/actions/ActionButton.tsx";
import { CREATE_TARGET } from "../../../shared/actions/shortcuts.ts";
import { DescriptionField } from "../../../shared/components/DescriptionField.tsx";
import { OptionSelect } from "../../../shared/components/OptionSelect.tsx";
import type { ConfirmOptions } from "../../../shared/confirm.tsx";
import { createLocalForm } from "../../../shared/createLocalForm.ts";
import { createSavedPatch } from "../../../shared/entity/createSavedPatch.ts";
import type { SheetNavState } from "../../../shared/entity/createSheetNav.ts";
import { createEntityDraft } from "../../../shared/entity/entityCommands.ts";
import { EntityQrBlock } from "../../../shared/entity/EntityQr.tsx";
import { SheetCreateFooter } from "../../../shared/entity/SheetCreateFooter.tsx";
import { InlineError } from "../../../shared/InlineError.tsx";
import { HistorySection } from "../../../shared/log/HistorySection.tsx";
import type { SyncedField } from "../../../shared/syncedField.ts";
import type { SheetOpenProps } from "../../../shared/types.ts";
import { rowViewKey } from "../../../shared/views/viewKey.ts";
import type { Item, ItemPatch } from "../data/inventoryData.ts";
import {
	useItemActions,
	useItems,
	useItemTypes,
} from "../data/inventoryData.ts";
import { itemEntity } from "../entity.ts";
import { itemFields } from "../fields.ts";
import { createCopyFromKeys } from "../inventoryActions.ts";

import { AssetTagInput } from "./AssetTagInput.tsx";
import { detailsFromItem } from "./copyFromItem.ts";
import { CopyFromItemDialog } from "./CopyFromItemDialog.tsx";
import { createInventoryCommands } from "./inventoryCommands.ts";
import {
	createInventorySheetActions,
	InventorySheetHeader,
} from "./SheetHeaderActions.tsx";

const DELETE_ITEM_CONFIRM: ConfirmOptions = {
	title: "Delete this item?",
	message: "This can't be undone.",
	confirmLabel: "Delete",
	tone: "danger",
};

/** The rows the skeleton stands in for: the sheet's own fields. */
const PLACEHOLDER_FIELDS = [
	itemFields.assetTag,
	itemFields.typeName,
	itemFields.description,
];

type ItemSheetProps = SheetOpenProps & {
	item?: Item | undefined;
	initialAssetTag?: string | undefined;
	/** True when the sheet is open for a real row (`requestedId()` set) whose
	 *  data hasn't loaded yet — distinct from create, where there is no id at
	 *  all. Wins over `item` (which is undefined in both states). */
	loading?: boolean | undefined;
	nav?: SheetNavState | undefined;
};

function isAssetTagValid(tag: string): boolean {
	return parseAssetTag(tag).isOk();
}

/** The item's actions, and its create form's local fields. A create form
 *  keeps its text locally; only Create writes. */
function createItemForm(props: ItemSheetProps) {
	const actions = useItemActions();

	const commands = createInventoryCommands<
		Parameters<typeof actions.create>[0],
		Id<"items">,
		ItemPatch
	>({
		actions,
		id: () => props.item?._id,
		onClose: () => {
			draft.onOpenChange(false);
		},
	});

	// The form starts over when the sheet opens, and when a scanned tag
	// changes while it is open: the tag is where the form starts, not a change.
	const local = createLocalForm(() =>
		props.open ? (props.initialAssetTag ?? "") : undefined
	);
	const assetTag = local.field(() => props.initialAssetTag ?? "");
	const typeId = local.field<Id<"itemTypes"> | null>(() => null);
	const description = local.field<string | null>(() => null);
	const draft = createEntityDraft(
		props,
		() => props.item !== undefined,
		{
			assetTag: assetTag.field,
			typeId: typeId.field,
			description: description.field,
		},
		"new item"
	);

	function tagLooksValid() {
		return isAssetTagValid(assetTag.value());
	}

	return {
		assetTag,
		typeId,
		description,
		draft,
		/** Spread onto the `Sheet.Root`, before its own `onOpenChange`. */
		sheet: {
			...draft.sheet,
			onOpenChange: commands.onOpenChange(draft.onOpenChange),
		},
		update: actions.update,
		formError: commands.failure.error,
		tagLooksValid,
		/** Fills the type and description from another item. */
		copyFrom: (source: Item): void => {
			const details = detailsFromItem(source);
			typeId.set(details.typeId);
			description.set(details.description);
		},
		async createItem() {
			const selected = typeId.value();
			if (!tagLooksValid() || selected === null) return;
			const text = description.value();
			await commands.create({
				typeId: selected,
				assetTag: assetTag.value(),
				...(text !== null && { description: text }),
			});
		},
		/** Deletes the open row (asked first, by its Delete). */
		remove: commands.remove,
	};
}

type ItemForm = ReturnType<typeof createItemForm>;

/** The create form's copy-from-item button and its dialog. Create-only, so an
 *  edit sheet (or a peek) never subscribes to the whole items list. The button
 *  is disabled while there is nothing to copy; the dialog closes with the
 *  sheet. */
function CopyFromItem(props: {
	isSheetOpen: boolean;
	onCopy: (source: Item) => void;
}) {
	const items = useItems();
	const [copyOpen, setCopyOpen] = createSignal(false);
	const copy = createCopyFromKeys({
		isFormOpen: () => props.isSheetOpen,
		hasItems: () => (items.data() ?? []).length > 0,
		openDialog: () => {
			setCopyOpen(true);
		},
	});
	createEffect(
		on(
			() => props.isSheetOpen,
			(isOpen) => {
				if (!isOpen) setCopyOpen(false);
			}
		)
	);
	return (
		<>
			<ActionButton
				action={copy}
				target={CREATE_TARGET}
				variant="tertiary"
			/>
			<CopyFromItemDialog
				open={copyOpen()}
				onOpenChange={setCopyOpen}
				items={items.data() ?? []}
				onSelect={props.onCopy}
			/>
		</>
	);
}

/** The item type picker, labelled "name · category". It cannot be cleared: an
 *  item always has a type. */
function ItemTypeSelect<Key = unknown>(props: {
	typeId: SyncedField<Id<"itemTypes"> | null, Key>;
	resetKey?: Key | undefined;
	/** The type's label, shown in place of the picker while locked. */
	lockedLabel?: string | undefined;
	locked: boolean;
}) {
	const types = useItemTypes();
	return (
		<PropertyRow field={itemFields.typeName}>
			<Show
				when={!props.locked}
				fallback={<span>{props.lockedLabel}</span>}
			>
				<OptionSelect<Id<"itemTypes">, Key>
					label={itemFields.typeName.label}
					labelHidden
					placeholder="Choose a type"
					options={(types.data() ?? []).map((itemType) => ({
						value: itemType._id,
						label: `${itemType.name} · ${itemType.categoryName}`,
					}))}
					value={props.typeId.value()}
					resetKey={props.resetKey}
					required
					onCommit={(value, key) => props.typeId.commit(value, key)}
				/>
			</Show>
		</PropertyRow>
	);
}

/** The item's QR code and link, collapsible. */
function ItemQrSection(props: {
	item: Accessor<Item>;
	openSections: Accessor<string[]>;
	onOpenSectionsChange: (sections: string[]) => void;
}) {
	return (
		<Accordion.Root
			multiple
			value={props.openSections()}
			onValueChange={(details) => {
				props.onOpenSectionsChange(details.value);
			}}
		>
			<Accordion.Item value="qr">
				<Accordion.ItemTitle>QR &amp; link</Accordion.ItemTitle>
				<Accordion.ItemContent>
					<EntityQrBlock {...itemEntity.qr!(props.item())} />
				</Accordion.ItemContent>
			</Accordion.Item>
		</Accordion.Root>
	);
}

/** The saved fields of an existing item: its read-only tag, then the type and
 *  description, each written at once to the row it was made on. Mounted only
 *  while a row exists, so every write names its row. */
function ItemSavedFields(props: {
	id: Accessor<Id<"items">>;
	item: Accessor<Item | undefined>;
	locked: Accessor<boolean>;
	isOpen: Accessor<boolean>;
	update: ItemForm["update"];
	formError: ItemForm["formError"];
}): JSX.Element {
	const { patch, error } = createSavedPatch<Id<"items">, ItemPatch>({
		id: () => props.id(),
		update: (args) => props.update(args),
		isOpen: () => props.isOpen(),
	});
	const typeId: SyncedField<Id<"itemTypes"> | null, Id<"items">> = {
		value: () => props.item()?.typeId ?? null,
		// A required select never commits null; the guard narrows the type.
		commit: (value, key) =>
			value === null ? undefined : patch({ typeId: value }, key),
	};
	const description: SyncedField<string | null, Id<"items">> = {
		value: () => props.item()?.description ?? null,
		commit: (value, key) => patch({ description: value }, key),
	};
	return (
		<>
			<PropertyRow
				icon={itemFields.assetTag.icon}
				label={itemFields.assetTag.label}
			>
				<span>{props.item()?.assetTag}</span>
			</PropertyRow>
			<ItemTypeSelect
				typeId={typeId}
				resetKey={props.id()}
				locked={props.locked()}
				lockedLabel={
					props.item() &&
					`${props.item()?.typeName} · ${props.item()?.categoryName}`
				}
			/>
			<DescriptionField
				field={itemFields.description}
				value={description.value()}
				onCommit={(value, key) => description.commit(value, key)}
				resetKey={props.id()}
				readOnly={props.locked()}
			/>
			<InlineError message={error() ?? props.formError()} />
		</>
	);
}

/** The create form's own fields: asset tag, type and description, then the
 *  last action's failure. Nothing here is written until Create. */
function ItemNewFields(props: {
	form: ItemForm;
	onTagElement: (element: HTMLInputElement) => void;
}): JSX.Element {
	return (
		<>
			<AssetTagInput
				value={props.form.assetTag.value}
				onInput={props.form.assetTag.set}
				hasError={props.form.formError() !== null}
				onElement={props.onTagElement}
			/>
			<ItemTypeSelect typeId={props.form.typeId.field} locked={false} />
			<DescriptionField
				field={itemFields.description}
				value={props.form.description.value()}
				onCommit={(value, key) =>
					props.form.description.field.commit(value, key)
				}
				onInput={props.form.description.set}
			/>
			<InlineError message={props.form.formError()} />
		</>
	);
}

/** The sheet's actions: Delete and the edit lock on an item, Create on the
 *  form. */
function createItemSheetActions(props: ItemSheetProps, form: ItemForm) {
	const actions = createInventorySheetActions({
		scope: "item-sheet",
		noun: "item",
		confirm: DELETE_ITEM_CONFIRM,
		isOpen: () => props.open,
		isLoading: () => props.loading,
		row: () => props.item,
		remove: form.remove,
		error: form.formError,
		create: {
			can: () => form.tagLooksValid() && form.typeId.value() !== null,
			disabledReason: () => "Add a valid asset tag and type first",
			run: () => form.createItem(),
		},
	});
	return actions;
}

export function ItemSheet(props: ItemSheetProps): JSX.Element {
	const form = createItemForm(props);
	// Controlled + onValueChange so the section actually collapses (matches
	// community's PersonDetail). A bare `value` with no setter pins it open.
	const [openSections, setOpenSections] = createSignal(["qr"]);

	function isEdit() {
		return props.item !== undefined;
	}

	const actions = createItemSheetActions(props, form);

	let tagElement: HTMLInputElement | undefined;

	return (
		<Sheet.Root
			open={props.open}
			prebuild={props.prebuild}
			morphId={props.item?._id}
			{...form.sheet}
			initialFocusEl={() => tagElement ?? null}
		>
			<InventorySheetHeader
				title={props.item?.assetTag ?? "New item"}
				loading={props.loading}
				nav={props.nav}
				viewKey={rowViewKey(itemEntity, props.item)}
				actions={actions}
				isOpen={props.open}
				placeholderFields={PLACEHOLDER_FIELDS}
			/>
			<Sheet.Body loading={props.loading}>
				<Show when={!isEdit()}>
					<CopyFromItem
						isSheetOpen={props.open && !props.loading}
						onCopy={form.copyFrom}
					/>
				</Show>
				<Show
					when={props.item?._id}
					fallback={
						<ItemNewFields
							form={form}
							onTagElement={(element) => {
								tagElement = element;
							}}
						/>
					}
				>
					{(id) => (
						<ItemSavedFields
							id={id}
							item={() => props.item}
							locked={() => actions.isLocked()}
							isOpen={() => props.open}
							update={form.update}
							formError={form.formError}
						/>
					)}
				</Show>
				<Show when={props.item}>
					{(item) => (
						<ItemQrSection
							item={item}
							openSections={openSections}
							onOpenSectionsChange={setOpenSections}
						/>
					)}
				</Show>
				<HistorySection table="items" id={props.item?._id} />
			</Sheet.Body>
			<SheetCreateFooter
				create={actions.create}
				isCreating={actions.isCreating()}
			/>
		</Sheet.Root>
	);
}
