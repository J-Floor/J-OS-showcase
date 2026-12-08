import { Skeleton, SkeletonList } from "@j-os/design-system";
import { createSignal, onCleanup } from "solid-js";

import { defineDemo } from "../../../demo/types.ts";

import styles from "./Skeleton.demo.module.scss";

const LOADING_TOGGLE_MS = 2000;

function SkeletonDemo() {
	const [loading, setLoading] = createSignal(true);
	const timer = setInterval(() => {
		setLoading((value) => !value);
	}, LOADING_TOGGLE_MS);
	onCleanup(() => {
		clearInterval(timer);
	});

	return (
		<div class={styles.stack}>
			<p class={styles.caption}>Measured — shimmers over its children</p>
			<Skeleton visible={loading()}>
				<div class={styles.row}>
					<div class={styles.avatar} />
					<div>
						<p class={styles.name}>Jane Doe</p>
						<p class={styles.line}>
							Loaded a couple lines of text here
						</p>
					</div>
				</div>
			</Skeleton>
			<p class={styles.caption}>Manual — bars of a known shape</p>
			<Skeleton width="short" />
			<Skeleton width="long" />
			<Skeleton width="medium" />
			<p class={styles.caption}>SkeletonList — a stack of bars</p>
			<SkeletonList rows={4} />
		</div>
	);
}

export const skeletonDemo = defineDemo({
	title: "Skeleton",
	render: () => <SkeletonDemo />,
	controls: {},
});
