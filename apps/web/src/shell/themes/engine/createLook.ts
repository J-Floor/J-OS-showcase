import {
	type Accessor,
	createEffect,
	createSignal,
	on,
	onCleanup,
} from "solid-js";

import type { Look } from "./look.ts";

type Loadable = { load: () => Promise<Look> };

/** A look that could not load fills no slot, so the layer below shows. */
const NOTHING: Look = {};

/** The look named by `key`, loaded when the key names it. Undefined while it
 *  loads and while there is no key. */
export function createLook<Key extends string>(
	key: Accessor<Key | undefined>,
	registry: Record<Key, Loadable>
): Accessor<Look | undefined> {
	const [look, setLook] = createSignal<Look>();
	createEffect(
		on(key, (current) => {
			setLook(undefined);
			if (current === undefined) return;
			let isCurrent = true;
			onCleanup(() => {
				isCurrent = false;
			});
			registry[current].load().then(
				(loaded) => {
					if (isCurrent) setLook(loaded);
				},
				(error: unknown) => {
					// oxlint-disable-next-line eslint/no-console -- a look that does not load leaves the app as it is, so the console is the only place that says so
					console.error(`[themes] ${current} did not load`, error);
					if (isCurrent) setLook(NOTHING);
				}
			);
		})
	);
	return look;
}
