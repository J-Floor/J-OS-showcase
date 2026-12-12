import type { JSX } from "solid-js";

import { Icon } from "../Icon/Icon.tsx";

import styles from "./LockIcon.module.scss";

export type LockIconProps = {
	/** Raised shackle (unlocked) when true, seated (locked) when false. */
	open: boolean;
	class?: string | undefined;
};

/**
 * A padlock whose shackle swings between seated and raised when `open`
 * changes, so a lock's change of state can be shown rather than swapped.
 * Built on `Icon`, so it is sized and coloured like a glyph and carries
 * `data-icon`: `Button` treats it as a prefix and typography mixins size it.
 * `data-open` sits on the svg, since `Icon` forwards no extra attributes.
 * Static under reduced motion.
 */
export function LockIcon(props: LockIconProps): JSX.Element {
	return (
		<Icon class={props.class}>
			<svg
				class={styles.svg}
				data-open={props.open ? "true" : "false"}
				viewBox="0 0 24 24"
			>
				<path class={styles.shackle} d="M8 10V7a4 4 0 0 1 8 0v3" />
				<rect class={styles.body} x="5" y="10" width="14" height="11" />
				<circle class={styles.keyhole} cx="12" cy="15.5" r="1.25" />
			</svg>
		</Icon>
	);
}
