import { PropertyRow, Sheet } from "@j-os/design-system";
import { type Accessor, createSignal, type JSX, Show } from "solid-js";

import type { Id } from "../../../../convex/_generated/dataModel";
import { DescriptionField } from "../../../shared/components/DescriptionField.tsx";
import { OptionSelect } from "../../../shared/components/OptionSelect.tsx";
import type { ConfirmOptions } from "../../../shared/confirm.tsx";
import { createLocalForm } from "../../../shared/createLocalForm.ts";
import { createSavedPatch } from "../../../shared/entity/createSavedPatch.ts";
import type { SheetNavState } from "../../../shared/entity/createSheetNav.ts";
import { createEntityDraft } from "../../../shared/entity/entityCommands.ts";
import { SheetCreateFooter } from "../../../shared/entity/SheetCreateFooter.tsx";
import { InlineError } from "../../../shared/InlineError.tsx";
import { HistorySection } from "../../../shared/log/HistorySection.tsx";
import type { SyncedField } from "../../../shared/syncedField.ts";
import type { SheetOpenProps } from "../../../shared/types.ts";
import { rowViewKey } from "../../../shared/views/viewKey.ts";
import type { ItemType, ItemTypePatch } from "../data/inventoryData.ts";
import {
	useCategories,
	useItemsByType,
	useItemTypeActions,
} from "../data/inventoryData.ts";
import { itemTypeEntity } from "../entity.ts";
import { itemTypeFields } from "../fields.ts";

import { createInventoryCommands } from "./inventoryCommands.ts";
import { NameField } from "./InventoryForm.tsx";
import { RelatedListSection } from "./RelatedListSection.tsx";
import {
	createInventorySheetActions,
	InventorySheetHeader,
} from "./SheetHeaderActions.tsx";

const DELETE_ITEM_TYPE_CONFIRM: ConfirmOptions = {
	title: "Delete this item type?",
	message:
		"This can't be undone. Items that still use it will block the delete.",
	confirmLabel: "Delete",
	tone: "danger",
};

type ItemTypeSheetProps = SheetOpenProps & {
	itemType?: ItemType | undefined;
	/** True when the sheet is open for a real row (`requestedId()` set) whose
	 *  data hasn't loaded yet — distinct from create, where there is no id at
	 *  all. Wins over `itemType` (which is undefined in both states). */
	loading?: boolean | undefined;
	nav?: SheetNavState | undefined;
};

/** The item type's actions, and its create form's local fields. A create
 *  form keeps its text locally; only Create writes. */
function createItemTypeForm(props: ItemTypeSheetProps) {
	const actions = useItemTypeActions();

	const commands = createInventoryCommands<
		Parameters<typeof actions.create>[0],
		Id<"itemTypes">,
		ItemTypePatch
	>({
		actions,
		id: () => props.itemType?._id,
		onClose: () => {
			draft.onOpenChange(false);
		},
	});

	const local = createLocalForm(() => (props.open ? true : undefined));
	const name = local.field(() => "");
	const categoryId = local.field<Id<"itemCategories"> | null>(() => null);
	const description = local.field<string | null>(() => null);
	const draft = createEntityDraft(
		props,
		() => props.itemType !== undefined,
		{
			name: name.field,
			categoryId: categoryId.field,
			description: description.field,
		},
		"new item type"
	);

	return {
		name,
		categoryId,
		description,
		/** Spread onto the `Sheet.Root`. */
		sheet: {
			...draft.sheet,
			onOpenChange: commands.onOpenChange(draft.onOpenChange),
		},
		formError: commands.failure.error,
		update: actions.update,
		async createItemType() {
			const selected = categoryId.value();
			if (!name.value().trim() || selected === null) return;
			const text = description.value();
			await commands.create({
				name: name.value(),
				categoryId: selected,
				...(text !== null && { description: text }),
			});
		},
		/** Deletes the open row (asked first, by its Delete). */
		remove: commands.remove,
	};
}

type ItemTypeForm = ReturnType<typeof createItemTypeForm>;

/** The open type's items. Subscribes only while the sheet is open AND an
 *  existing (saved) type is selected: closed or create-mode passes
 *  `undefined`, which `useItemsByType` treats as "don't subscribe". */
function useOpenTypeItems(props: ItemTypeSheetProps) {
	return useItemsByType(() =>
		props.open && props.itemType ? props.itemType._id : undefined
	);
}

/** The type's category picker. Clearing is refused: a type always has one. */
function CategoryRow<Key = unknown>(props: {
	categoryId: SyncedField<Id<"itemCategories"> | null, Key>;
	resetKey?: Key | undefined;
	/** The category's name, shown in place of the picker while locked. */
	lockedLabel?: string | undefined;
	locked: boolean;
}): JSX.Element {
	const categories = useCategories();
	return (
		<PropertyRow field={itemTypeFields.categoryName}>
			<Show
				when={!props.locked}
				fallback={<span>{props.lockedLabel}</span>}
			>
				<OptionSelect<Id<"itemCategories">, Key>
					label={itemTypeFields.categoryName.label}
					labelHidden
					placeholder="Choose a category"
					options={(categories.data() ?? []).map((category) => ({
						value: category._id,
						label: category.name,
					}))}
					value={props.categoryId.value()}
					resetKey={props.resetKey}
					required
					onCommit={(value, key) =>
						props.categoryId.commit(value, key)
					}
				/>
			</Show>
		</PropertyRow>
	);
}

/** The saved fields of an existing item type. Each change is written at once,
 *  to the row it was made on. Mounted only while a row exists. */
function ItemTypeSavedFields(props: {
	id: Accessor<Id<"itemTypes">>;
	itemType: Accessor<ItemType | undefined>;
	locked: Accessor<boolean>;
	isOpen: Accessor<boolean>;
	update: ItemTypeForm["update"];
	formError: ItemTypeForm["formError"];
	nameRef: (element: HTMLInputElement) => void;
}): JSX.Element {
	const { patch, error } = createSavedPatch<Id<"itemTypes">, ItemTypePatch>(
		props
	);
	const name: SyncedField<string, Id<"itemTypes">> = {
		value: () => props.itemType()?.name ?? "",
		commit: (value, key) => patch({ name: value }, key),
	};
	const categoryId: SyncedField<
		Id<"itemCategories"> | null,
		Id<"itemTypes">
	> = {
		value: () => props.itemType()?.categoryId ?? null,
		// A required select never commits null; the guard narrows the type.
		commit: (value, key) =>
			value === null ? undefined : patch({ categoryId: value }, key),
	};
	const description: SyncedField<string | null, Id<"itemTypes">> = {
		value: () => props.itemType()?.description ?? null,
		commit: (value, key) => patch({ description: value }, key),
	};
	return (
		<>
			<NameField
				name={name}
				resetKey={props.id()}
				locked={props.locked()}
				ref={props.nameRef}
			/>
			<CategoryRow
				categoryId={categoryId}
				resetKey={props.id()}
				locked={props.locked()}
				lockedLabel={props.itemType()?.categoryName}
			/>
			<DescriptionField
				field={itemTypeFields.description}
				value={description.value()}
				onCommit={(value, key) => description.commit(value, key)}
				resetKey={props.id()}
				readOnly={props.locked()}
			/>
			<InlineError message={error() ?? props.formError()} />
		</>
	);
}

/** The type's items, then its History: the sections below its fields. The
 *  items list is for a saved type only. */
function ItemTypeRelated(props: {
	itemType: ItemTypeSheetProps["itemType"];
	items: ReturnType<typeof useOpenTypeItems>;
	openItems: Accessor<string[]>;
	onOpenItemsChange: (sections: string[]) => void;
}): JSX.Element {
	return (
		<>
			<Show when={props.itemType}>
				<RelatedListSection
					value="items"
					title="Items"
					emptyText="No items yet"
					rows={() => props.items.data()}
					label={(row) => row.assetTag}
					openSection={props.openItems}
					onOpenSectionChange={props.onOpenItemsChange}
				/>
			</Show>
			<HistorySection table="itemTypes" id={props.itemType?._id} />
		</>
	);
}

/** The create form's own fields: name, category and description, then the last
 *  action's failure. Nothing here is written until Create. */
function ItemTypeNewFields(props: {
	form: ItemTypeForm;
	nameRef: (element: HTMLInputElement) => void;
}): JSX.Element {
	return (
		<>
			<NameField
				name={props.form.name.field}
				onInput={props.form.name.set}
				invalid={props.form.formError() !== null}
				ref={props.nameRef}
			/>
			<CategoryRow
				categoryId={props.form.categoryId.field}
				locked={false}
			/>
			<DescriptionField
				field={itemTypeFields.description}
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

export function ItemTypeSheet(props: ItemTypeSheetProps): JSX.Element {
	const form = createItemTypeForm(props);
	// Controlled + onValueChange so the section actually collapses (matches
	// the events attendees accordion). A bare `value` with no setter pins it
	// open. Starts open since it's the only section in this accordion.
	const [openItemsSection, setOpenItemsSection] = createSignal<string[]>([
		"items",
	]);

	const itemsQuery = useOpenTypeItems(props);
	const actions = createItemTypeActions(props, form);

	let nameElement: HTMLInputElement | undefined;

	return (
		<Sheet.Root
			open={props.open}
			prebuild={props.prebuild}
			morphId={props.itemType?._id}
			{...form.sheet}
			initialFocusEl={() => nameElement ?? null}
		>
			<InventorySheetHeader
				title={props.itemType?.name ?? "New item type"}
				loading={props.loading}
				nav={props.nav}
				viewKey={rowViewKey(
					itemTypeEntity,
					props.loading ? undefined : props.itemType
				)}
				actions={actions}
				isOpen={props.open}
				placeholderFields={[
					itemTypeFields.name,
					itemTypeFields.categoryName,
					itemTypeFields.description,
				]}
			/>
			<Sheet.Body loading={props.loading}>
				<Show
					when={props.itemType?._id}
					fallback={
						<ItemTypeNewFields
							form={form}
							nameRef={(element) => {
								nameElement = element;
							}}
						/>
					}
				>
					{(id) => (
						<ItemTypeSavedFields
							id={id}
							itemType={() => props.itemType}
							locked={() => actions.isLocked()}
							isOpen={() => props.open}
							update={form.update}
							formError={form.formError}
							nameRef={(element) => {
								nameElement = element;
							}}
						/>
					)}
				</Show>
				<ItemTypeRelated
					itemType={props.itemType}
					items={itemsQuery}
					openItems={openItemsSection}
					onOpenItemsChange={setOpenItemsSection}
				/>
			</Sheet.Body>
			<SheetCreateFooter
				create={actions.create}
				isCreating={actions.isCreating()}
			/>
		</Sheet.Root>
	);
}

/** The sheet's actions: Delete and the edit lock on a type, Create on the
 *  form. */
function createItemTypeActions(props: ItemTypeSheetProps, form: ItemTypeForm) {
	return createInventorySheetActions({
		scope: "item-type-sheet",
		noun: "item type",
		confirm: DELETE_ITEM_TYPE_CONFIRM,
		isOpen: () => props.open,
		isLoading: () => props.loading,
		row: () => props.itemType,
		remove: form.remove,
		error: form.formError,
		create: {
			can: () =>
				form.name.value().trim() !== "" &&
				form.categoryId.value() !== null,
			disabledReason: () => "Add a name and category first",
			run: () => form.createItemType(),
		},
	});
}
