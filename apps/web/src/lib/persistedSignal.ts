import { readStored, writeStored } from "@j-os/design-system";
import { ignore } from "@j-os/result";
import { createEffect, createSignal, type Signal } from "solid-js";

/**
 * A string signal whose value is mirrored to `localStorage` under `key`, so it
 * survives reloads. Reads the stored value on creation (falling back to
 * `initial`) and writes back whenever it changes. A disabled or full store
 * never breaks the UI: the value just doesn't persist.
 */
export function createPersistedSignal(
	key: string,
	initial: string
): Signal<string> {
	const [value, setValue] = createSignal(
		readStored("local", key).unwrapOr(null) ?? initial
	);
	createEffect(() => {
		ignore(writeStored("local", key, value()));
	});
	return [value, setValue];
}
