import { createMemo, createUniqueId } from "solid-js";

import { FULL_TURN } from "../../../../lib/fullTurn.ts";
import type { Stage } from "../../engine/look.ts";

import { moonPhase } from "./moonPhase.ts";
import styles from "./skies.module.scss";

/** The moon: a full face, with the unlit part laid over it at its phase. */
const MOON_RADIUS = 20;
const HALF_TURN = 0.5;
const PHASE_QUARTER = 0.25;
const PHASE_THREE_QUARTERS = 0.75;
const SEA_OPACITY = 0.62;
const SHADOW_OPACITY = 0.93;
const SEA = "light-dark(#a9b6dc,#b3aa8c)";
const PIT = "light-dark(#b9c4e4,#c4bb9c)";
const RIM = "light-dark(#fff,#fffbe6)";
/** By day the unlit part is as pale as the sky; at night it is just darker. */
const SHADOW = "light-dark(var(--jf-surface-bg-base),#141a3c)";
const HIGHLIGHT_LIGHT = "light-dark(#fbfcff,#f8f1d6)";
const HIGHLIGHT_DARK = "light-dark(#d3dbf1,#cfc4a0)";

/** The unlit part's outline, as path data: a half disc, then an arc whose
 *  bulge is the terminator. Its width is 0 at a quarter and the full radius at
 *  a new or full moon. */
export function terminatorPath(phase: number): string {
	const isWaxing = phase < HALF_TURN;
	const isThin = phase < PHASE_QUARTER || phase > PHASE_THREE_QUARTERS;
	const bulge = (Math.abs(Math.cos(phase * FULL_TURN)) * MOON_RADIUS).toFixed(
		1
	);
	return `M0-${MOON_RADIUS}A${MOON_RADIUS} ${MOON_RADIUS} 0 0 ${isWaxing ? 0 : 1} 0 ${MOON_RADIUS}A${bulge} ${MOON_RADIUS} 0 0 ${isWaxing === isThin ? 0 : 1} 0-${MOON_RADIUS}z`;
}

export function Moon(props: { stage: Stage }) {
	const id = createUniqueId();
	const shadow = createMemo(() =>
		terminatorPath(moonPhase(props.stage.now()))
	);
	return (
		<svg class={styles.moon} viewBox="-24 -24 48 48" aria-hidden="true">
			<defs>
				<radialGradient id={id} cx=".42" cy=".38" r=".62">
					<stop offset=".35" stop-color={HIGHLIGHT_LIGHT} />
					<stop offset="1" stop-color={HIGHLIGHT_DARK} />
				</radialGradient>
				<clipPath id={`${id}c`}>
					<circle r={MOON_RADIUS} />
				</clipPath>
			</defs>
			<g clip-path={`url(#${id}c)`}>
				<circle r={MOON_RADIUS} fill={`url(#${id})`} />
				<g fill={SEA} opacity={SEA_OPACITY}>
					<path d="M-13-11c3-5 9-6 12-3 2 3 0 7-4 8-3 1-4 4-8 3-3-2-2-5 0-8z" />
					<path d="M-17-3c3-2 6 0 7 3 0 4 3 5 2 8-2 3-6 1-8-2-2-3-3-7-1-9z" />
					<path d="M1-12c3-2 7-1 7 2s-3 5-6 4-4-4-1-6z" />
					<path d="M5-6c4-2 8 0 9 3 0 3-3 4-3 7-2 3-6 1-6-2-2-3-3-6 0-8z" />
					<path d="M14-9c2-1 4 1 3 3s-4 1-4-1z" />
					<path d="M-7 7c2-2 5-1 5 1s-3 4-5 3-1-3 0-4z" />
				</g>
				<g fill={PIT} stroke={RIM} stroke-width=".5">
					<circle cx="-2" cy="14" r="1.9" />
					<circle cx="5" cy="11" r="1.3" />
					<circle cx="9" cy="13" r="1" />
					<circle cx="-9" cy="13" r="1.1" />
					<circle cx="1" cy="4" r="1.2" />
					<circle cx="-6" cy="1" r="1.4" />
					<circle cx="13" cy="7" r="1.2" />
					<circle cx="2" cy="17.5" r=".9" />
				</g>
				<path
					d="M-2 14L-9 5M-2 14L4 3M-2 14L-13 15M-2 14L9 17"
					stroke={RIM}
					stroke-width=".5"
					opacity=".55"
				/>
				<path d={shadow()} fill={SHADOW} opacity={SHADOW_OPACITY} />
			</g>
		</svg>
	);
}
