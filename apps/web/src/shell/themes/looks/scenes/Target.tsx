import { createSignal, For, type JSX } from "solid-js";

import { FULL_TURN } from "../../../../lib/fullTurn.ts";
import type { Stage } from "../../engine/look.ts";

import { Property } from "./Prop.tsx";
import styles from "./scenes.module.scss";

const CENTRE = 85;
const SPREAD_RADIUS = 62;
const HOLE_RADIUS = 4.5;
const HOLE_LIMIT = 8;
const RING_OUTER = 72;
const RING_MIDDLE = 58;
const RING_INNER = 44;
const RINGS = [RING_OUTER, RING_MIDDLE, RING_INNER];
const BULL_RADIUS = 32;
const RING_BULL = 18;
const RING_CENTRE = 6;
const INNER_RINGS = [RING_BULL, RING_CENTRE];

type Hole = { x: number; y: number };

/** A shot lands at a random point of the target's face. */
function shot(): Hole {
	const angle = Math.random() * FULL_TURN;
	const distance = Math.random() * SPREAD_RADIUS;
	return {
		x: CENTRE + Math.cos(angle) * distance,
		y: CENTRE + Math.sin(angle) * distance,
	};
}

/** The shooting target: each press shoots a hole, and the last eight stay. */
export function Target(props: { stage: Stage }): JSX.Element {
	const [holes, setHoles] = createSignal<readonly Hole[]>([]);

	return (
		<Property
			stage={props.stage}
			name="target"
			onPress={() =>
				setHoles((list) => [...list, shot()].slice(-HOLE_LIMIT))
			}
		>
			<svg viewBox="0 0 170 210" class={styles.target}>
				<path
					d="M48 90L24 210M122 90l24 120M85 90v116"
					stroke="#7a5230"
					stroke-width="8"
				/>
				<path
					d="M5 5h160v160H5z"
					fill="#f6f1e2"
					stroke="#b9ad8f"
					stroke-width="2"
				/>
				<For each={RINGS}>
					{(radius) => (
						<circle
							cx={CENTRE}
							cy={CENTRE}
							r={radius}
							fill="none"
							stroke="#222"
							stroke-width="1.5"
						/>
					)}
				</For>
				<circle
					cx={CENTRE}
					cy={CENTRE}
					r={BULL_RADIUS}
					fill="#1b1b1b"
				/>
				<For each={INNER_RINGS}>
					{(radius) => (
						<circle
							cx={CENTRE}
							cy={CENTRE}
							r={radius}
							fill="none"
							stroke="#fff"
						/>
					)}
				</For>
				<g data-part="holes">
					<For each={holes()}>
						{(hole) => (
							<circle
								cx={hole.x}
								cy={hole.y}
								r={HOLE_RADIUS}
								fill="#d8232a"
								stroke="#fff"
							/>
						)}
					</For>
				</g>
			</svg>
		</Property>
	);
}
