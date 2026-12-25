import { onCleanup, onMount } from "solid-js";

import type { Stage } from "../../engine/look.ts";

import { createFlashClock } from "./flashClock.ts";
import styles from "./skies.module.scss";

/** The flash's peak opacity: stronger on a light sky than a dark one. */
const PEAK_LIGHT = 0.95;
const PEAK_DARK = 0.45;

/** Starts the flash's animation again: removing the class and reading a layout
 *  property flushes the removal, so the class added next runs the animation. */
function restart(flash: HTMLElement): void {
	flash.classList.remove(styles.go);
	flash.getBoundingClientRect();
	flash.classList.add(styles.go);
}

/** A white-out of the whole sky, now and then. Still, there is none. */
export function Lightning(props: { stage: Stage }) {
	let flash: HTMLElement | undefined;

	onMount(() => {
		if (props.stage.isStill()) return;
		const clock = createFlashClock();
		const stop = props.stage.onFrame((seconds) => {
			if (clock.advance(seconds) && flash) restart(flash);
		});
		onCleanup(stop);
	});

	return (
		<i
			ref={(element) => {
				flash = element;
			}}
			class={styles.flash}
			style={{
				"--peak": String(
					props.stage.theme() === "light" ? PEAK_LIGHT : PEAK_DARK
				),
			}}
			aria-hidden="true"
		/>
	);
}
