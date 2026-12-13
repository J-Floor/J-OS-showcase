import type { JSX } from "solid-js";

import styles from "./CliScreen.module.scss";

/** The centred page and card every CLI decision page sits in. */
export function CliScreen(props: { children: JSX.Element }): JSX.Element {
	return (
		<main class={styles.screen}>
			<div class={styles.card}>{props.children}</div>
		</main>
	);
}
