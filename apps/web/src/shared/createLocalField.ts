import { createSignal } from "solid-js";

import type { SyncedField } from "./syncedField.ts";

/** A create form's field: plain local state. A commit or a keystroke only sets
 *  it; nothing is written until the form's Create action sends the whole
 *  form once. */
export function createLocalField<Value>(initial: Value) {
	const [value, setValue] = createSignal<Value>(initial);
	function set(next: Value) {
		setValue(() => next);
	}
	const field: SyncedField<Value> = {
		value,
		commit: set,
	};
	return { field, value, set };
}
