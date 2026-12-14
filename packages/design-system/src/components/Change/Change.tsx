import type { JSX } from "solid-js";
import { Show } from "solid-js";

import { Icon } from "../Icon/Icon.tsx";

import styles from "./Change.module.scss";

export type ChangeProps = {
	before: JSX.Element;
	after: JSX.Element;
	/** The field's label, shown once above the change. Pass it when the old and new controls carry no label of their own. */
	label?: string | undefined;
};

/** A value that changes: the old one struck through and muted, an arrow, the new one. */
export function Change(props: ChangeProps): JSX.Element {
	return (
		<div class={styles.root} data-scope="change" data-part="root">
			<Show when={props.label}>
				<span class={styles.label} data-part="label">
					{props.label}
				</span>
			</Show>
			<div class={styles.row} data-part="row">
				<div class={styles.before} data-part="before">
					<span class={styles.srOnly}>Changed from </span>
					{props.before}
				</div>
				<Icon class={styles.arrow}>trending_flat</Icon>
				<div class={styles.after} data-part="after">
					<span class={styles.srOnly}>to </span>
					{props.after}
				</div>
			</div>
		</div>
	);
}
