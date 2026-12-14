import type { JSX } from "solid-js";

import { DescriptionField } from "../../../shared/components/DescriptionField.tsx";
import type { SyncedField } from "../../../shared/syncedField.ts";

/** A task's or project's description row: the field's value and its commit,
 *  and the create form's keystroke hook. */
export function SheetDescriptionRow<Key = unknown>(props: {
	description: SyncedField<string | null, Key>;
	resetKey: Key | undefined;
	maxLength: number;
	onInput?: ((text: string) => void) | undefined;
	/** Shows the text, takes no input. */
	readOnly?: boolean | undefined;
	/** Keeps the label as the accessible name, hidden visually. */
	labelHidden?: boolean | undefined;
}): JSX.Element {
	return (
		<DescriptionField
			value={props.description.value()}
			onCommit={(value, key) => props.description.commit(value, key)}
			resetKey={props.resetKey}
			maxLength={props.maxLength}
			onInput={props.onInput}
			readOnly={props.readOnly === true}
			labelHidden={props.labelHidden}
		/>
	);
}
