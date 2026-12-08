import { Input } from "@j-os/design-system";

import type { SyncedField } from "../../../shared/syncedField.ts";

/** The required name box, saved on blur or Enter (a blank one is refused with
 *  "Required."). A create form also passes `onInput`, so each keystroke reaches
 *  its local state at once. `ref` receives the input so the sheet can focus it
 *  on open. */
export function NameField<Key = unknown>(props: {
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
