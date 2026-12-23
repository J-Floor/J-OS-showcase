import { Show } from "solid-js";

import styles from "./LogoCaption.module.scss";

/** The text under a large logo centred on a full-screen cover. */
export function LogoCaption(props: {
	text: string;
	detail?: string | undefined;
}) {
	return (
		<p class={styles.caption}>
			{props.text}
			<Show when={props.detail}>
				{(detail) => <span class={styles.detail}>{detail()}</span>}
			</Show>
		</p>
	);
}
