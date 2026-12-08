import { type Accessor, createEffect, on } from "solid-js";

import { createLocalField } from "./createLocalField.ts";

/** A create form's local fields and their one reset rule: every field starts
 *  over each time `start()` changes to a defined value. A sheet passes a key
 *  while it is open and `undefined` while it is closed, so a close keeps the
 *  text while the sheet fades out, and a change of the key while open (a
 *  scanned tag, say) starts the form over. Nothing is written until the
 *  form's Create action sends it. Each `field` reads its initial value at the
 *  reset, so a prop the initial value depends on applies from then on. */
export function createLocalForm(start: Accessor<unknown>) {
	const resets: (() => void)[] = [];
	createEffect(
		on(
			start,
			(key) => {
				if (key === undefined) return;
				for (const reset of resets) reset();
			},
			{ defer: true }
		)
	);
	return {
		field<Value>(initial: () => Value) {
			const local = createLocalField(initial());
			resets.push(() => {
				local.set(initial());
			});
			return local;
		},
	};
}
