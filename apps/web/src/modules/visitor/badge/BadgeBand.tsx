import { Spinner } from "@j-os/design-system";
import type { JSX } from "solid-js";
import { Show } from "solid-js";

import styles from "./Badge.module.scss";

/** The dark band at the foot of a badge: the button the card ends in. While
 *  `isBusy`, a spinner shows and the band is `aria-busy`. */
export function BadgeBand(props: {
	type?: "submit" | "button";
	isBusy?: boolean;
	onClick?: () => void;
	children: JSX.Element;
}): JSX.Element {
	return (
		<>
			{/* oxlint-disable-next-line react/forbid-elements -- the badge's own full-width dark band; Button's look would fight the card */}
			<button
				class={styles.band}
				type={props.type ?? "submit"}
				aria-busy={props.isBusy ? "true" : undefined}
				onClick={() => props.onClick?.()}
			>
				<Show when={props.isBusy}>
					<Spinner size="20px" />
				</Show>
				{props.children}
			</button>
		</>
	);
}
