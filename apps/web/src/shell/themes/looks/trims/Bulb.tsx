import type { JSX } from "solid-js";

import styles from "./Bulb.module.scss";

/** A bulb hung from its hook at (0, 0): a small hook, then the bulb under it. */
const HOOK_WIDTH = 3;
const HOOK_HEIGHT = 4;
const HOOK_TOP = -1;
const BULB_DROP = 6;
const BULB_RADIUS = 3.6;
const HALF = 2;

export function Bulb(props: { tone: string }): JSX.Element {
	return (
		<>
			<rect
				class={styles.hook}
				x={-HOOK_WIDTH / HALF}
				y={HOOK_TOP}
				width={HOOK_WIDTH}
				height={HOOK_HEIGHT}
			/>
			<circle
				class={styles.bulb}
				style={{ "--tone": props.tone }}
				cx={0}
				cy={BULB_DROP}
				r={BULB_RADIUS}
			/>
		</>
	);
}
