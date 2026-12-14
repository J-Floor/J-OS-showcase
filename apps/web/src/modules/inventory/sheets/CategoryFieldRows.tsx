import type { JSX } from "solid-js";

import { type CardMode, modeOf } from "../../../shared/entity/cardMode.tsx";
import type { SyncedField } from "../../../shared/syncedField.ts";
import { categoryFields } from "../fields.ts";

import { InventoryDescriptionRow, InventoryNameRow } from "./InventoryForm.tsx";

/** The category's fields as its rows show them. */
export type CategoryField = "name" | "description";

/** The category's rows: name and description. A saved category binds them to its row, a create form to
 *  its local state, and a held CLI call to its record. `mode` decides which rows show and which are
 *  read-only; edit mode is the sheet as it always was. */
export function CategoryRows<Key = unknown>(props: {
	mode?: CardMode<CategoryField> | undefined;
	name: SyncedField<string, Key>;
	description: SyncedField<string | null, Key>;
	/** Each keystroke's name, for a create form that holds its own text. */
	onNameInput?: ((text: string) => void) | undefined;
	/** The create form's failure, shown on the name box. */
	nameInvalid?: boolean | undefined;
	/** Each keystroke's description, for a create form that holds its own text. */
	onDescriptionInput?: ((text: string) => void) | undefined;
	resetKey?: Key | undefined;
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
			<InventoryDescriptionRow
				mode={modeOf(props.mode)}
				name="description"
				field={props.description}
				definition={categoryFields.description}
				locked={props.locked}
				resetKey={props.resetKey}
				onInput={props.onDescriptionInput}
			/>
		</>
	);
}
