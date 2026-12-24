import { Logo } from "@j-os/design-system";
import type { JSX } from "solid-js";

import { APP_NAME } from "../../../lib/constants.ts";

import styles from "./LetterPage.module.scss";

type LetterPhoto = "arrival" | "people";

/** The dark page behind the letter: a grey photo fading into the ground.
 *  Always dark, whatever the app theme. While the letter folds (`folding`),
 *  the page clips what flies out and the photo fades in. */
export function LetterPage(props: {
	photo: LetterPhoto;
	folding?: boolean | undefined;
	children: JSX.Element;
}) {
	return (
		<main
			class={styles.page}
			classList={{ [styles.folding]: props.folding === true }}
			data-theme="dark"
		>
			<div
				class={styles.photo}
				data-photo={props.photo}
				aria-hidden="true"
			/>
			{props.children}
		</main>
	);
}

/** The J floor mark, framed, linking to the landing page. */
export function HomeLink() {
	return (
		<a
			class={styles.homeLink}
			href="https://thejfloor.com"
			aria-label={APP_NAME}
		>
			<Logo class={styles.mark} />
		</a>
	);
}
