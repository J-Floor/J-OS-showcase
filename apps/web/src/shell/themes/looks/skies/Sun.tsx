import type { Stage } from "../../engine/look.ts";

import styles from "./skies.module.scss";

/** The soft sun in the top corner; `isHot` makes it larger and redder. */
export function Sun(props: { stage: Stage; isHot?: boolean }) {
	return (
		<i
			class={styles.sun}
			classList={{ [styles.hot]: props.isHot === true }}
			aria-hidden="true"
		/>
	);
}
