import { PropertyRow } from "@j-os/design-system";
import { type JSX, Show } from "solid-js";

import type { Id } from "../../../../convex/_generated/dataModel";
import {
	type CardMode,
	isShown,
	ModeValue,
	modeOf,
} from "../../../shared/entity/cardMode.tsx";
import type { SyncedField } from "../../../shared/syncedField.ts";
import { useCategories } from "../data/inventoryData.ts";
import { itemTypeFields } from "../fields.ts";

import { HeldReferencePicker } from "./HeldReferencePicker.tsx";
import { InventoryDescriptionRow, InventoryNameRow } from "./InventoryForm.tsx";

/** The item type's fields as its rows show them. */
export type ItemTypeField = "name" | "categoryId" | "description";

/** The category picker, without its row. Read-only, or locked on a saved row with the edit toggle off,
 *  it shows the pick with no input. Clearing is refused: a type always has one. */
function CategoryPicker<Key = unknown>(props: {
	categoryId: SyncedField<Id<"itemCategories"> | null, Key>;
	resetKey?: Key | undefined;
	/** The category's name, shown in place of the picker while locked. */
	lockedLabel?: string | undefined;
	/** Each id a held record shows, mapped to its name: shown when the roster does not hold the category. */
	names: Readonly<Record<string, string>>;
	locked: boolean;
	readOnly: boolean;
}): JSX.Element {
	const categories = useCategories();
	return (
		<HeldReferencePicker
			value={props.categoryId}
			label={itemTypeFields.categoryName.label}
			placeholder="Choose a category"
			options={(categories.data() ?? []).map((category) => ({
				value: category._id,
				label: category.name,
			}))}
			resetKey={props.resetKey}
			lockedLabel={props.lockedLabel}
			names={props.names}
			locked={props.locked}
			readOnly={props.readOnly}
		/>
	);
}

/** The item type's rows: name, category and description. A saved type binds them to its row, a create
 *  form to its local state, and a held CLI call to its record. `mode` decides which rows show and which
 *  are read-only; edit mode is the sheet as it always was. */
export function ItemTypeRows<Key = unknown>(props: {
	mode?: CardMode<ItemTypeField> | undefined;
	name: SyncedField<string, Key>;
	categoryId: SyncedField<Id<"itemCategories"> | null, Key>;
	description: SyncedField<string | null, Key>;
	/** Each keystroke's name, for a create form that holds its own text. */
	onNameInput?: ((text: string) => void) | undefined;
	/** The create form's failure, shown on the name box. */
	nameInvalid?: boolean | undefined;
	/** Each keystroke's description, for a create form that holds its own text. */
	onDescriptionInput?: ((text: string) => void) | undefined;
	resetKey?: Key | undefined;
	/** The category's name, shown in place of the picker while locked. */
	categoryLabel?: string | undefined;
	/** Each id a held record shows, mapped to its name. */
	names?: Readonly<Record<string, string>> | undefined;
	/** The edit toggle: an existing row's fields stay locked until it is on. */
	locked: boolean;
	nameRef?: ((element: HTMLInputElement) => void) | undefined;
}): JSX.Element {
	return (
		<>
			<InventoryNameRow
				mode={modeOf(props.mode)}
				name="name"
				field={props.name}
				locked={props.locked}
				resetKey={props.resetKey}
				onInput={props.onNameInput}
				invalid={props.nameInvalid}
				nameRef={props.nameRef}
			/>
			<Show when={isShown(modeOf(props.mode), "categoryId")}>
				<PropertyRow field={itemTypeFields.categoryName}>
					<ModeValue
						mode={modeOf(props.mode)}
						name="categoryId"
						field={props.categoryId}
					>
						{(field, isLocked) => (
							<CategoryPicker
								categoryId={field}
								resetKey={props.resetKey}
								lockedLabel={props.categoryLabel}
								names={props.names ?? {}}
								locked={props.locked}
								readOnly={isLocked}
							/>
						)}
					</ModeValue>
				</PropertyRow>
			</Show>
			<InventoryDescriptionRow
				mode={modeOf(props.mode)}
				name="description"
				field={props.description}
				definition={itemTypeFields.description}
				locked={props.locked}
				resetKey={props.resetKey}
				onInput={props.onDescriptionInput}
			/>
		</>
	);
}
