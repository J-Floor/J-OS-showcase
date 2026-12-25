import { For, Show } from "solid-js";

import type { Stage } from "../../engine/look.ts";

import styles from "./skies.module.scss";

/** Where one cloud sits, and how far into its drift it starts. */
type CloudPlace = { left: string; top: string; delay: string };

const CLOUDS: readonly CloudPlace[] = [
	{ left: "-60px", top: "-90px", delay: "0s" },
	{ left: "44%", top: "-60px", delay: "-50s" },
	{ left: "16%", top: "46%", delay: "-25s" },
];

/** The clouds on a clear sky. Under `isDark` they sit under a dimming layer. */
export function Clouds(props: { stage: Stage; isDark?: boolean }) {
	return (
		<Show when={props.isDark === true} fallback={<CloudList />}>
			<div class={styles.dim}>
				<CloudList />
			</div>
		</Show>
	);
}

function CloudList() {
	return (
		<For each={CLOUDS}>
			{(cloud) => (
				<i
					class={styles.cloud}
					style={{
						"--cloud-left": cloud.left,
						"--cloud-top": cloud.top,
						"--cloud-delay": cloud.delay,
					}}
					aria-hidden="true"
				/>
			)}
		</For>
	);
}
