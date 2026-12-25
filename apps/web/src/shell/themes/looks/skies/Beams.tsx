import { For, type JSX } from "solid-js";

import type { Stage } from "../../engine/look.ts";

import styles from "./skies.module.scss";

/** Four searchlight beams, each swinging at its own pace and place. */
const BEAM_COLOURS = ["#ff2fa8", "#22d3ee", "#a3ff12", "#8b5cff"] as const;
const BEAM_FIRST_LEFT_PERCENT = 8;
const BEAM_SPACING_PERCENT = 24;
const BEAM_PHASE_STEP_SECONDS = 2.3;
const BEAM_BASE_SECONDS = 5;
const BEAM_OPACITY_DARK = 0.42;
const BEAM_OPACITY_LIGHT = 0.5;

/** The beams are fainter on a dark sky than on a light one. */
function opacityOf(stage: Stage): string {
	return String(
		stage.theme() === "light" ? BEAM_OPACITY_LIGHT : BEAM_OPACITY_DARK
	);
}

export function Beams(props: { stage: Stage }) {
	const beams = BEAM_COLOURS.map((colour, index) => ({
		colour,
		left: `${BEAM_FIRST_LEFT_PERCENT + index * BEAM_SPACING_PERCENT}%`,
		delay: `-${index * BEAM_PHASE_STEP_SECONDS}s`,
		duration: `${BEAM_BASE_SECONDS + index}s`,
	}));
	return (
		<For each={beams}>
			{(beam): JSX.Element => (
				<i
					class={styles.beam}
					style={{
						"--c": beam.colour,
						"--beam-opacity": opacityOf(props.stage),
						"--beam-left": beam.left,
						"--beam-delay": beam.delay,
						"--beam-duration": beam.duration,
					}}
					aria-hidden="true"
				/>
			)}
		</For>
	);
}
