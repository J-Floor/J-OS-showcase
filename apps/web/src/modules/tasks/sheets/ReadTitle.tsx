import type { JSX } from "solid-js";

import styles from "./ReadTitle.module.scss";

/** A task's or project's name as plain text, labelled above. A held change hides the label:
 *  the change shows it once. */
export function ReadTitle(props: {
	label: string;
	labelHidden: boolean;
	value: string;
}): JSX.Element {
	return (
		<div class={styles.root}>
			<span
				class={styles.label}
				data-hidden={props.labelHidden ? "" : undefined}
			>
				{props.label}
			</span>
			<span class={styles.text}>{props.value}</span>
		</div>
	);
}
