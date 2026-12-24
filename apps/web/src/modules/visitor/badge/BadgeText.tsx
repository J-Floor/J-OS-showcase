import { A } from "@solidjs/router";
import { Show, type JSX } from "solid-js";

import styles from "./Badge.module.scss";

/** What a side of the badge says, large. Focus moves here after a turn. */
export function BadgeHeading(props: { children: JSX.Element }): JSX.Element {
	return (
		<h1 class={styles.heading} tabIndex={-1} data-badge-focus="">
			{props.children}
		</h1>
	);
}

/** The text under a heading. */
export function BadgeText(props: { children: JSX.Element }): JSX.Element {
	return <p class={styles.text}>{props.children}</p>;
}

/** A line below the badge, on the dark page. */
export function BadgeUnder(props: { children: JSX.Element }): JSX.Element {
	return <p class={styles.under}>{props.children}</p>;
}

/** The pill below the badge: a page of the app, with the router's `state`,
 *  or another site. */
export function BadgePill(props: {
	href: string;
	state?: object;
	children: JSX.Element;
}): JSX.Element {
	return (
		<Show
			when={props.href.startsWith("/")}
			fallback={
				<a class={styles.pill} href={props.href}>
					{props.children}
				</a>
			}
		>
			<A class={styles.pill} href={props.href} state={props.state}>
				{props.children}
			</A>
		</Show>
	);
}
