import { onCleanup, onMount, Show } from "solid-js";

import { boxCamera, viewAt } from "../world/camera.ts";
import { mapFrame } from "../world/mapFrame.ts";
import { createMapRenderer, type MapRenderer } from "../world/mapRenderer.ts";

import styles from "./Space.module.scss";

/** Draws one quiet frame of the Europe map, filling the renderer's canvas. */
function drawStill(renderer: MapRenderer) {
	const size = renderer.fit();
	const box = { x: 0, y: 0, ...size };
	const view = viewAt(0, { start: boxCamera(box), fit: box });
	renderer.draw(mapFrame(view, 0, true));
}

/** The plain version's own picture of the map, drawn each time it comes into view. */
function StillMap() {
	let canvas!: HTMLCanvasElement;
	onMount(() => {
		if (typeof IntersectionObserver === "undefined") return;
		let renderer: MapRenderer | null | undefined;
		const watcher = new IntersectionObserver(([entry]) => {
			if (!entry.isIntersecting) return;
			renderer ??= createMapRenderer(canvas);
			if (renderer) drawStill(renderer);
		});
		watcher.observe(canvas);
		onCleanup(() => {
			watcher.disconnect();
			renderer?.dispose();
		});
	});
	return <canvas ref={canvas} class={styles.still} aria-hidden="true" />;
}

/**
 * Europe as dots, with connections from across the continent coming in to
 * Zurich. On the pinned stage this box only marks where the map goes: the
 * stage's own canvas draws it there (see world/mapStage.ts) and follows it out
 * to the world. The plain version, with `drawsItself`, draws a still map in it.
 */
export function SpaceMap(props: {
	anchor?: (box: HTMLDivElement) => void;
	drawsItself?: boolean;
}) {
	return (
		<div
			ref={(box) => props.anchor?.(box)}
			class={styles.map}
			role="img"
			aria-label="Map of Europe: connections from cities across the continent all lead to Zurich"
		>
			<Show when={props.drawsItself}>
				<StillMap />
			</Show>
		</div>
	);
}
