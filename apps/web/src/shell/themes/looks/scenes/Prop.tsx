import { onCleanup, onMount, type JSX } from "solid-js";

import type { Stage } from "../../engine/look.ts";

import { isInside } from "./inside.ts";
import styles from "./scenes.module.scss";

type PropertyProps = {
	stage: Stage;
	/** The prop's name, for `data-prop`. */
	name: string;
	/** Called for a press inside the prop's box that no control took. */
	onPress: () => void;
	/** Gets the prop's element once it is drawn. */
	ref?: (element: HTMLDivElement) => void;
	children?: JSX.Element;
};

/** A drawing that stands at the bottom right of the page. It takes no pointer
 *  events of its own: a press reaches it only as a free press, one where no
 *  control of the app lies. It stands above the floating stack, if there is one. */
export function Property(props: PropertyProps): JSX.Element {
	let element: HTMLDivElement | undefined;

	onMount(() => {
		// oxlint-disable-next-line solid-reactivity -- the press listener lives as long as this mount, on the stage it was given
		const stop = props.stage.onFreePress((x, y) => {
			if (!element || !isInside(element, x, y)) return;
			props.onPress();
		});
		onCleanup(stop);
	});

	function attach(node: HTMLDivElement): void {
		element = node;
		props.ref?.(node);
	}

	return (
		<div
			ref={(node) => {
				attach(node);
			}}
			class={styles.prop}
			data-prop={props.name}
			aria-hidden="true"
		>
			{props.children}
		</div>
	);
}
