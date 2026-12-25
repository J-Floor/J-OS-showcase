import { For, onCleanup, onMount, type JSX } from "solid-js";

import type { Stage } from "../../engine/look.ts";
import { sizeOf } from "../../engine/size.ts";

import {
	BAT_SCALES,
	BAT_WIDTH,
	beatOf,
	createBats,
	poseOf,
	RELEASE_BEAT,
	stepBat,
	type Bat,
	type Pose,
} from "./bats.ts";
import styles from "./scenes.module.scss";

const WING_PIVOT = 1.5;
const WING_DIRECTIONS = [1, -1];

/** Sets a bat's body and its two wings for one pose. */
function paint(
	body: HTMLDivElement,
	wings: readonly SVGPathElement[],
	pose: Pose
): void {
	body.style.transform = `translate(${pose.left.toFixed(1)}px,${pose.top.toFixed(1)}px) rotate(${pose.tilt.toFixed(1)}deg)`;
	const wing = `rotate(${pose.wingAngle.toFixed(1)} ${WING_PIVOT} 0) scale(${pose.fold.toFixed(2)} 1)`;
	for (const path of wings) path.setAttribute("transform", wing);
}

function BatArt(props: {
	setWing: (element: SVGPathElement) => void;
}): JSX.Element {
	return (
		<svg viewBox="-30 -16 60 32">
			<For each={WING_DIRECTIONS}>
				{(direction) => (
					<g transform={`scale(${direction} 1)`}>
						<path
							ref={props.setWing}
							d="M1.5-3C6-9 11-13 16-12L29-4C25-4 22-1 21 4 18 0 14 1 12 6 9 2 5 2 1.5 5z"
						/>
					</g>
				)}
			</For>
			<path d="M0-5C3-5 4 0 2.5 5L0 9-2.5 5C-4 0-3-5 0-5z" />
			<path d="M-3.5-6L-3.2-12-1-9H1L3.2-12 3.5-6C3-3-3-3-3.5-6z" />
		</svg>
	);
}

/** Bats that flit about the page. Still, each bat sits at its release point, in
 *  one picture. Moving, each steps on every frame. */
export function Bats(props: { stage: Stage }): JSX.Element {
	const bodies: (HTMLDivElement | undefined)[] = [];
	const wings: SVGPathElement[][] = BAT_SCALES.map(() => []);
	let bats: Bat[] = [];

	function show(index: number, beat: number): void {
		const bat = bats.at(index);
		const body = bodies.at(index);
		if (!bat || !body) return;
		paint(body, wings[index] ?? [], poseOf(bat, beat));
	}

	onMount(() => {
		bats = createBats(sizeOf(props.stage.root));
		bats.forEach((_bat, index) => {
			show(index, RELEASE_BEAT);
		});
		if (props.stage.isStill()) return;
		let elapsed = 0;
		// oxlint-disable-next-line solid-reactivity -- the frame loop lives as long as this mount, on the stage it was given
		const stop = props.stage.onFrame((seconds) => {
			elapsed += seconds;
			const bounds = sizeOf(props.stage.root);
			bats.forEach((bat, index) => {
				stepBat(bat, seconds, elapsed, bounds);
				show(index, beatOf(bat));
			});
		});
		onCleanup(stop);
	});

	return (
		<For each={BAT_SCALES}>
			{(scale, index) => (
				<div
					class={styles.bat}
					aria-hidden="true"
					style={{ "--bat-width": `${BAT_WIDTH * scale}px` }}
					ref={(element) => {
						bodies[index()] = element;
					}}
				>
					<BatArt
						setWing={(element) => {
							wings[index()]?.push(element);
						}}
					/>
				</div>
			)}
		</For>
	);
}
