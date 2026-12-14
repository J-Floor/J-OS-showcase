import { Change, type FieldDefinition, PropertyRow } from "@j-os/design-system";
import { type JSX, Show } from "solid-js";

import type { SyncedField } from "../syncedField.ts";

/** How a card renders its rows. `edit`: controls commit. `read`: the sheet's read-only text, no controls.
 *  `cli`: the same text, only the `fields` a held call shows, and old → new for each field in `before`. */
export type CardMode<Field extends string = string> =
	| { kind: "edit" }
	| { kind: "read" }
	| {
			kind: "cli";
			fields: "all" | readonly Field[];
			before: Partial<Record<Field, unknown>>;
	  };

export const EDIT_MODE: Extract<CardMode, { kind: "edit" }> = { kind: "edit" };

/** A row's mode: its prop, or the sheet's edit mode when none is given. */
export function modeOf<Field extends string>(
	mode: CardMode<Field> | undefined
): CardMode<Field> {
	return mode ?? EDIT_MODE;
}

/** A row's title: a field's definition, or its own icon and label. */
export type RowTitle =
	| { field: FieldDefinition }
	| { icon: string; label: string };

/** Whether a mode shows a field's row. */
export function isShown<Field extends string>(
	mode: CardMode<Field>,
	field: Field
): boolean {
	return (
		mode.kind !== "cli" ||
		mode.fields === "all" ||
		mode.fields.includes(field)
	);
}

/** Whether a mode's controls are read-only. */
export function isReadOnly(mode: CardMode): boolean {
	return mode.kind !== "edit";
}

/** A field that holds one value and commits nothing: a read-only card's binding. */
export function fixedField<Value, Key = unknown>(
	value: Value
): SyncedField<Value, Key> {
	return { value: () => value, commit: () => {} };
}

/** One row's value in a mode: the control, or in `cli` with a held value the control for the old
 *  value, an arrow, and the control for the new one. `children` renders the control for a field.
 *  `isLabelHidden` is true for both sides of a held change that has a `label`: the change shows
 *  that label once above them, so each control hides its own. Otherwise the controls keep theirs. */
export function ModeValue<Field extends string, Value, Key = unknown>(props: {
	mode: CardMode<Field>;
	name: Field;
	field: SyncedField<Value, Key>;
	/** The row's label, shown once above a held change. */
	label?: string | undefined;
	children: (
		field: SyncedField<Value, Key>,
		isLocked: boolean,
		isLabelHidden: boolean
	) => JSX.Element;
}): JSX.Element {
	function held(): { value: Value } | undefined {
		const mode = props.mode;
		if (mode.kind !== "cli" || !Object.hasOwn(mode.before, props.name))
			return undefined;
		return { value: mode.before[props.name] as Value };
	}
	function hasLabel(): boolean {
		return Boolean(props.label);
	}
	return (
		<Show
			when={held()}
			fallback={props.children(
				props.field,
				isReadOnly(props.mode),
				false
			)}
		>
			{(before) => (
				<Change
					label={props.label}
					before={props.children(
						fixedField<Value, Key>(before().value),
						true,
						hasLabel()
					)}
					after={props.children(props.field, true, hasLabel())}
				/>
			)}
		</Show>
	);
}

/** A row in a mode: shown when the mode shows `name`, under its title. Its value cell holds `children`
 *  (the control in edit, the sheet's read-only text in read and cli), with ModeValue's old → new for a held value.
 *  `ref` reaches the row's element, for an effect anchored to the row. */
export function ModeRow<Field extends string, Value, Key = unknown>(props: {
	mode?: CardMode<Field> | undefined;
	name: Field;
	title: RowTitle;
	field: SyncedField<Value, Key>;
	ref?: ((element: HTMLDivElement) => void) | undefined;
	children: (
		field: SyncedField<Value, Key>,
		isLocked: boolean
	) => JSX.Element;
}): JSX.Element {
	return (
		<Show when={isShown(modeOf(props.mode), props.name)}>
			<PropertyRow
				{...props.title}
				ref={(element) => props.ref?.(element)}
			>
				<ModeValue
					mode={modeOf(props.mode)}
					name={props.name}
					field={props.field}
				>
					{(field, isLocked) => props.children(field, isLocked)}
				</ModeValue>
			</PropertyRow>
		</Show>
	);
}
