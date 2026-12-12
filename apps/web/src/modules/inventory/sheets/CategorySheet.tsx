import { Sheet } from "@j-os/design-system";
import { type Accessor, createSignal, type JSX, Show } from "solid-js";

import type { Id } from "../../../../convex/_generated/dataModel";
import { DescriptionField } from "../../../shared/components/DescriptionField.tsx";
import type { ConfirmOptions } from "../../../shared/confirm.tsx";
import { createLocalForm } from "../../../shared/createLocalForm.ts";
import { createSavedPatch } from "../../../shared/entity/createSavedPatch.ts";
import type { SheetNavState } from "../../../shared/entity/createSheetNav.ts";
import { createEntityDraft } from "../../../shared/entity/entityCommands.ts";
import { SheetCreateFooter } from "../../../shared/entity/SheetCreateFooter.tsx";
import { InlineError } from "../../../shared/InlineError.tsx";
import { HistorySection } from "../../../shared/log/HistorySection.tsx";
import type { SheetOpenProps } from "../../../shared/types.ts";
import { rowViewKey } from "../../../shared/views/viewKey.ts";
import type { Category, CategoryPatch } from "../data/inventoryData.ts";
import {
	useCategoryActions,
	useItemTypesByCategory,
} from "../data/inventoryData.ts";
import { categoryEntity } from "../entity.ts";
import { categoryFields } from "../fields.ts";

import { createInventoryCommands } from "./inventoryCommands.ts";
import { NameField } from "./InventoryForm.tsx";
import { RelatedListSection } from "./RelatedListSection.tsx";
import {
	createInventorySheetActions,
	InventorySheetHeader,
} from "./SheetHeaderActions.tsx";

const DELETE_CATEGORY_CONFIRM: ConfirmOptions = {
	title: "Delete this category?",
	message:
		"This can't be undone. Item types that still use it will block the delete.",
	confirmLabel: "Delete",
	tone: "danger",
};

type CategorySheetProps = SheetOpenProps & {
	category?: Category | undefined;
	/** True when the sheet is open for a real row (`requestedId()` set) whose
	 *  data hasn't loaded yet — distinct from create, where there is no id at
	 *  all. Wins over `category` (which is undefined in both states). */
	loading?: boolean | undefined;
	nav?: SheetNavState | undefined;
};

/** The category's fields and the actions that create and delete it. A create
 *  form keeps its text locally; only Create writes. */
function createCategoryForm(props: CategorySheetProps) {
	const actions = useCategoryActions();

	const commands = createInventoryCommands<
		Parameters<typeof actions.create>[0],
		Id<"itemCategories">,
		CategoryPatch
	>({
		actions,
		id: () => props.category?._id,
		onClose: () => {
			draft.onOpenChange(false);
		},
	});

	const local = createLocalForm(() => (props.open ? true : undefined));
	const name = local.field(() => "");
	const description = local.field<string | null>(() => null);
	const draft = createEntityDraft(
		props,
		() => props.category !== undefined,
		{ name: name.field, description: description.field },
		"new category"
	);

	return {
		name,
		description,
		/** Spread onto the `Sheet.Root`. */
		sheet: {
			...draft.sheet,
			onOpenChange: commands.onOpenChange(draft.onOpenChange),
		},
		formError: commands.failure.error,
		update: actions.update,
		async createCategory() {
			if (!name.value().trim()) return;
			const text = description.value();
			await commands.create({
				name: name.value(),
				...(text !== null && { description: text }),
			});
		},
		/** Deletes the open row (asked first, by its Delete). */
		remove: commands.remove,
	};
}

type CategoryForm = ReturnType<typeof createCategoryForm>;

/** The saved fields of an existing category. Each change is written at once,
 *  to the row it was made on. Mounted only while a row exists. */
function CategorySavedFields(props: {
	id: Accessor<Id<"itemCategories">>;
	category: Accessor<Category | undefined>;
	locked: Accessor<boolean>;
	isOpen: Accessor<boolean>;
	update: CategoryForm["update"];
	formError: CategoryForm["formError"];
	nameRef: (element: HTMLInputElement) => void;
}): JSX.Element {
	const { patch, error } = createSavedPatch<
		Id<"itemCategories">,
		CategoryPatch
	>(props);
	const name = {
		value: () => props.category()?.name ?? "",
		commit: (value: string, key?: Id<"itemCategories">) =>
			patch({ name: value }, key),
	};
	const description = {
		value: () => props.category()?.description ?? null,
		commit: (value: string | null, key?: Id<"itemCategories">) =>
			patch({ description: value }, key),
	};
	return (
		<>
			<NameField
				name={name}
				resetKey={props.id()}
				locked={props.locked()}
				ref={props.nameRef}
			/>
			<DescriptionField
				field={categoryFields.description}
				value={description.value()}
				onCommit={(value, key) => description.commit(value, key)}
				resetKey={props.id()}
				readOnly={props.locked()}
			/>
			<InlineError message={error() ?? props.formError()} />
		</>
	);
}

/** The open category's item types. Subscribes only while the sheet is open
 *  AND an existing (saved) category is selected: closed or create-mode passes
 *  `undefined`, which `useItemTypesByCategory` treats as "don't subscribe". */
function useOpenCategoryTypes(props: CategorySheetProps) {
	return useItemTypesByCategory(() =>
		props.open && props.category ? props.category._id : undefined
	);
}

/** The create form's own fields: name and description, then the last action's
 *  failure. Nothing here is written until Create. */
function CategoryNewFields(props: {
	form: CategoryForm;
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
			<DescriptionField
				field={categoryFields.description}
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

/** The sheet's actions: Delete and the edit lock on a category, Create on the
 *  form. */
function createCategorySheetActions(
	props: CategorySheetProps,
	form: CategoryForm
) {
	const actions = createInventorySheetActions({
		scope: "category-sheet",
		noun: "category",
		confirm: DELETE_CATEGORY_CONFIRM,
		isOpen: () => props.open,
		isLoading: () => props.loading,
		row: () => props.category,
		remove: form.remove,
		error: form.formError,
		create: {
			can: () => form.name.value().trim() !== "",
			disabledReason: () => "Add a name first",
			run: () => form.createCategory(),
		},
	});
	return actions;
}

export function CategorySheet(props: CategorySheetProps): JSX.Element {
	const form = createCategoryForm(props);
	// Controlled + onValueChange so the section actually collapses (matches
	// the events attendees accordion). A bare `value` with no setter pins it
	// open. Starts open since it's the only section in this accordion.
	const [openTypesSection, setOpenTypesSection] = createSignal<string[]>([
		"types",
	]);

	function isEdit() {
		return props.category !== undefined;
	}

	const typesQuery = useOpenCategoryTypes(props);

	const actions = createCategorySheetActions(props, form);

	let nameElement: HTMLInputElement | undefined;

	return (
		<Sheet.Root
			open={props.open}
			prebuild={props.prebuild}
			morphId={props.category?._id}
			{...form.sheet}
			initialFocusEl={() => nameElement ?? null}
		>
			<InventorySheetHeader
				title={props.category?.name ?? "New category"}
				loading={props.loading}
				nav={props.nav}
				viewKey={rowViewKey(categoryEntity, props.category)}
				actions={actions}
				isOpen={props.open}
				placeholderFields={[
					categoryFields.name,
					categoryFields.description,
				]}
			/>
			<Sheet.Body loading={props.loading}>
				<Show
					when={props.category?._id}
					fallback={
						<CategoryNewFields
							form={form}
							nameRef={(element) => {
								nameElement = element;
							}}
						/>
					}
				>
					{(id) => (
						<CategorySavedFields
							id={id}
							category={() => props.category}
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
				<Show when={isEdit()}>
					<RelatedListSection
						value="types"
						title="Item types"
						emptyText="No item types yet"
						rows={() => typesQuery.data()}
						label={(row) => row.name}
						openSection={openTypesSection}
						onOpenSectionChange={setOpenTypesSection}
					/>
				</Show>
				<HistorySection
					table="itemCategories"
					id={props.category?._id}
				/>
			</Sheet.Body>
			<SheetCreateFooter
				create={actions.create}
				isCreating={actions.isCreating()}
			/>
		</Sheet.Root>
	);
}
