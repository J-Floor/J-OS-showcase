import { type FieldDefinition, Input, PropertyRow } from "@j-os/design-system";
import { type JSX, Show } from "solid-js";

import { DescriptionField } from "../../../shared/components/DescriptionField.tsx";
import {
	type CardMode,
	isReadOnly,
	isShown,
	ModeValue,
} from "../../../shared/entity/cardMode.tsx";
import { ICONS } from "../../../shared/icons.ts";
import type { SyncedField } from "../../../shared/syncedField.ts";

/** The required name box, saved on blur or Enter (a blank one is refused with
 *  "Required."). A create form also passes `onInput`, so each keystroke reaches
 *  its local state at once. `ref` receives the input so the sheet can focus it
 *  on open. */
function NameField<Key = unknown>(props: {
	name: SyncedField<string, Key>;
	ref: (element: HTMLInputElement) => void;
	/** An existing row's fields stay locked until its edit toggle is on. */
	locked?: boolean;
	/** The record the field shows; see `Input`'s `resetKey`. */
	resetKey?: Key | undefined;
	/** Each keystroke's text, for a create form. */
	onInput?: ((text: string) => void) | undefined;
	invalid?: boolean;
}) {
	return (
		<Input<Key>
			label="Name"
			required
			readOnly={props.locked === true}
			ref={(element: HTMLInputElement) => {
				props.ref(element);
			}}
			value={props.name.value()}
			resetKey={props.resetKey}
			onCommit={(value, key) => props.name.commit(value, key)}
			onValueChange={(event) => {
				props.onInput?.(event.currentTarget.value);
			}}
			invalid={props.invalid === true}
		/>
	);
}

/** The name row of an inventory record, in its mode: the required name box, locked by the sheet's edit
 *  toggle (`locked`); in a read-only card, the name as text under its label. */
export function InventoryNameRow<Field extends string, Key = unknown>(props: {
	mode: CardMode<Field>;
	name: Field;
	field: SyncedField<string, Key>;
	locked: boolean;
	resetKey?: Key | undefined;
	onInput?: ((text: string) => void) | undefined;
	invalid?: boolean | undefined;
	nameRef?: ((element: HTMLInputElement) => void) | undefined;
}): JSX.Element {
	return (
		<Show when={isShown(props.mode, props.name)}>
			<Show
				when={isReadOnly(props.mode)}
				fallback={
					<ModeValue
						mode={props.mode}
						name={props.name}
						field={props.field}
					>
						{(field) => (
							<NameField
								name={field}
								resetKey={props.resetKey}
								locked={props.locked}
								onInput={props.onInput}
								invalid={props.invalid === true}
								ref={(element) => {
									props.nameRef?.(element);
								}}
							/>
						)}
					</ModeValue>
				}
			>
				<PropertyRow icon={ICONS.name} label="Name">
					<ModeValue
						mode={props.mode}
						name={props.name}
						field={props.field}
					>
						{(field) => <span>{field.value()}</span>}
					</ModeValue>
				</PropertyRow>
			</Show>
		</Show>
	);
}

/** The description row of an inventory record, in its mode: the entity's description field, read-only
 *  while the sheet's edit toggle is off (`locked`) or the mode is read-only. */
export function InventoryDescriptionRow<
	Field extends string,
	Key = unknown,
>(props: {
	mode: CardMode<Field>;
	name: Field;
	field: SyncedField<string | null, Key>;
	/** The entity's own description definition (its label, as a table column names it). */
	definition: FieldDefinition;
	locked: boolean;
	resetKey?: Key | undefined;
	onInput?: ((text: string) => void) | undefined;
}): JSX.Element {
	return (
		<Show when={isShown(props.mode, props.name)}>
			<ModeValue mode={props.mode} name={props.name} field={props.field}>
				{(field, isLocked) => (
					<DescriptionField
						field={props.definition}
						value={field.value()}
						onCommit={(value, key) => field.commit(value, key)}
						onInput={props.onInput}
						resetKey={props.resetKey}
						readOnly={isLocked || props.locked}
					/>
				)}
			</ModeValue>
		</Show>
	);
}
