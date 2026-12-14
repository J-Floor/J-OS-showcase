import { PropertyRow } from "@j-os/design-system";
import { children, type JSX, Show } from "solid-js";

import type { Id } from "../../../../convex/_generated/dataModel";
import {
	type CardMode,
	isShown,
	ModeValue,
	modeOf,
} from "../../../shared/entity/cardMode.tsx";
import type { SyncedField } from "../../../shared/syncedField.ts";
import { useItemTypes } from "../data/inventoryData.ts";
import { itemFields } from "../fields.ts";

import { HeldReferencePicker } from "./HeldReferencePicker.tsx";
import { InventoryDescriptionRow } from "./InventoryForm.tsx";

/** The item's fields as its rows show them: the tag, the type and the description. */
export type ItemField = "assetTag" | "typeId" | "description";

/** The type picker, without its row. Read-only, or locked on a saved row with the edit toggle off, it
 *  shows the pick with no input. It cannot be cleared: an item always has a type. */
function ItemTypePicker<Key = unknown>(props: {
	typeId: SyncedField<Id<"itemTypes"> | null, Key>;
	resetKey?: Key | undefined;
	/** The type's label, shown in place of the picker while locked. */
	lockedLabel?: string | undefined;
	/** Each id a held record shows, mapped to its name: shown when the roster does not hold the type. */
	names: Readonly<Record<string, string>>;
	locked: boolean;
	readOnly: boolean;
}): JSX.Element {
	const types = useItemTypes();
	return (
		<HeldReferencePicker
			value={props.typeId}
			label={itemFields.typeName.label}
			placeholder="Choose a type"
			options={(types.data() ?? []).map((itemType) => ({
				value: itemType._id,
				label: `${itemType.name} · ${itemType.categoryName}`,
			}))}
			resetKey={props.resetKey}
			lockedLabel={props.lockedLabel}
			names={props.names}
			locked={props.locked}
			readOnly={props.readOnly}
		/>
	);
}

/** The item's rows: its tag, type and description. A saved item binds them to its row, a create form to
 *  its local state, and a held CLI call to its record. `mode` decides which rows show and which are
 *  read-only; edit mode is the sheet as it always was. */
export function ItemRows<Key = unknown>(props: {
	mode?: CardMode<ItemField> | undefined;
	/** The printed tag, shown read-only. */
	assetTag?: string | undefined;
	/** A create form's editable tag, shown in the tag's place. */
	tagInput?: JSX.Element;
	typeId: SyncedField<Id<"itemTypes"> | null, Key>;
	description: SyncedField<string | null, Key>;
	/** Each keystroke's description, for a create form that holds its own text. */
	onDescriptionInput?: ((text: string) => void) | undefined;
	resetKey?: Key | undefined;
	/** The type's label, shown in place of the picker while locked. */
	lockedLabel?: string | undefined;
	/** Each id a held record shows, mapped to its name. */
	names?: Readonly<Record<string, string>> | undefined;
	/** The edit toggle: an existing row's fields stay locked until it is on. */
	locked: boolean;
}): JSX.Element {
	// A JSX prop is a getter: reading it twice would build the create form's tag input twice.
	const tagInput = children(() => props.tagInput);
	return (
		<>
			<Show when={isShown(modeOf(props.mode), "assetTag")}>
				<Show
					when={tagInput()}
					fallback={
						<PropertyRow
							icon={itemFields.assetTag.icon}
							label={itemFields.assetTag.label}
						>
							<span>{props.assetTag}</span>
						</PropertyRow>
					}
				>
					{tagInput()}
				</Show>
			</Show>
			<Show when={isShown(modeOf(props.mode), "typeId")}>
				<PropertyRow field={itemFields.typeName}>
					<ModeValue
						mode={modeOf(props.mode)}
						name="typeId"
						field={props.typeId}
					>
						{(field, isLocked) => (
							<ItemTypePicker
								typeId={field}
								resetKey={props.resetKey}
								lockedLabel={props.lockedLabel}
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
				definition={itemFields.description}
				locked={props.locked}
				resetKey={props.resetKey}
				onInput={props.onDescriptionInput}
			/>
		</>
	);
}
