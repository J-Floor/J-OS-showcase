import { For } from "solid-js";

import styles from "./skies.module.scss";

/** Four bands of mist, one under the other, each drifting at its own pace. */
const MIST_BANDS = [
	{ top: "4%", delay: "0s" },
	{ top: "28%", delay: "-11s" },
	{ top: "52%", delay: "-22s" },
	{ top: "74%", delay: "-33s" },
];

export function Mist() {
	return (
		<For each={MIST_BANDS}>
			{(band) => (
				<i
					class={styles.mist}
					style={{
						"--mist-top": band.top,
						"--mist-delay": band.delay,
					}}
					aria-hidden="true"
				/>
			)}
		</For>
	);
}
