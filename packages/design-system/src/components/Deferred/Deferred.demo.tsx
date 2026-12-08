import { Button, Deferred } from "@j-os/design-system";
import { createSignal, For, Show } from "solid-js";

import { defineDemo } from "../../../demo/types.ts";

import styles from "./Deferred.demo.module.scss";

const ROW_COUNT = 2000;
const ROWS = Array.from({ length: ROW_COUNT }, (_, index) => index);

function SlowList() {
	// Deliberately heavy: 2 000 rows built synchronously, so the "build" half
	// of Deferred's paint-first-build-second contract is visible.
	return (
		<ul class={styles.list}>
			<For each={ROWS}>
				{(row) => <li class={styles.item}>Row {row}</li>}
			</For>
		</ul>
	);
}

function DeferredDemo() {
	const [visible, setVisible] = createSignal(true);
	function remount() {
		setVisible(false);
		requestAnimationFrame(() => setVisible(true));
	}

	return (
		<div class={styles.wrap}>
			<Button onClick={remount}>Remount</Button>
			<Show when={visible()}>
				<Deferred fallback={<p class={styles.skeleton}>Loading…</p>}>
					<SlowList />
				</Deferred>
			</Show>
		</div>
	);
}

export const deferredDemo = defineDemo({
	title: "Deferred",
	render: () => <DeferredDemo />,
	controls: {},
});
