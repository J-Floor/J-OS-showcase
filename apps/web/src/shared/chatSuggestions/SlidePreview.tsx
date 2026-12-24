import { createSignal, onCleanup, onMount } from "solid-js";

import styles from "./SlidePreview.module.scss";

/** The slide's design width: the page is laid out at this size, then scaled to the frame. */
const SLIDE_WIDTH = 3840;

/** The TV slide as the board will see it. The page runs with no scripts in a frame that
 *  shares no state with the app; only `srcdoc` changes as the board edits, so the frame is
 *  not rebuilt on every keystroke. */
export function SlidePreview(props: { srcdoc: string }) {
	const [scale, setScale] = createSignal(0);
	let frame: HTMLDivElement | undefined;
	onMount(() => {
		if (frame === undefined) return;
		const element = frame;
		const observer = new ResizeObserver(() => {
			setScale(element.clientWidth / SLIDE_WIDTH);
		});
		observer.observe(element);
		onCleanup(() => {
			observer.disconnect();
		});
	});
	return (
		<div
			class={styles.frame}
			ref={(element) => {
				frame = element;
			}}
			style={{ "--slide-scale": String(scale()) }}
		>
			<iframe
				class={styles.slide}
				// oxlint-disable-next-line react/forbid-dom-props -- an iframe's title is its accessible name; a tooltip cannot name it
				title="Slide preview"
				tabIndex={-1}
				sandbox="allow-same-origin"
				srcdoc={props.srcdoc}
			/>
		</div>
	);
}
