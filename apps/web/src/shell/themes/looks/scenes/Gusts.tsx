import { For, onCleanup, onMount } from "solid-js";

import type { Stage } from "../../engine/look.ts";
import { type Size, sizeOf } from "../../engine/size.ts";

import {
	createGust,
	gustPaths,
	settleGust,
	stepGust,
	type Gust,
} from "./gust.ts";
import styles from "./scenes.module.scss";

const GUST_COUNT = 4;
/** Until the stage has a size, the gusts wait at nothing. */
const NO_SIZE: Size = { width: 0, height: 0 };

type DrawnGust = {
	state: Gust;
	trail: SVGPathElement | undefined;
	front: SVGPathElement | undefined;
};

function draw(gust: DrawnGust): void {
	const paths = gustPaths(gust.state);
	gust.trail?.setAttribute("d", paths.trail);
	gust.front?.setAttribute("d", paths.front);
}

/** Four gusts of wind, drawn in front of the page as a scene, each a head with its tail drawn as a line. Still, one
 *  settled picture of them; moving, each steps on every frame. */
export function Gusts(props: { stage: Stage }) {
	const drawn: DrawnGust[] = Array.from({ length: GUST_COUNT }, () => ({
		state: createGust(NO_SIZE),
		trail: undefined,
		front: undefined,
	}));

	onMount(() => {
		const stage = props.stage;
		for (const gust of drawn) gust.state = createGust(sizeOf(stage.root));
		if (stage.isStill()) {
			for (const gust of drawn) {
				settleGust(gust.state, sizeOf(stage.root));
				draw(gust);
			}
			return;
		}
		const stop = stage.onFrame((seconds) => {
			const field = sizeOf(stage.root);
			for (const gust of drawn) {
				stepGust(gust.state, seconds, field);
				draw(gust);
			}
		});
		onCleanup(stop);
	});

	return (
		<svg class={styles.gusts} aria-hidden="true">
			<For each={drawn}>
				{(gust) => (
					<g>
						<path
							ref={(element) => {
								gust.trail = element;
							}}
						/>
						<path
							ref={(element) => {
								gust.front = element;
							}}
						/>
					</g>
				)}
			</For>
		</svg>
	);
}
