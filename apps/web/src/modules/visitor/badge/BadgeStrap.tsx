import type { JSX } from "solid-js";

import styles from "./BadgePage.module.scss";
import { strapPath } from "./dropMotion.ts";

/** The parts of the strap the arrival writes to, filled by `ref` on mount. */
export type StrapParts = {
	ring?: SVGGElement;
	fold?: SVGPathElement;
	backBand?: SVGPathElement;
	frontBand?: SVGPathElement;
};

/** The strap and the ring, drawn as the approved link: one band behind the
 *  ring's top, the other over it. Strap black, the ring grey. */
export function BadgeStrap(props: {
	id: string;
	parts: StrapParts;
}): JSX.Element {
	return (
		<div class={styles.strap} aria-hidden="true">
			<svg viewBox="0 0 120 150">
				<defs>
					<clipPath id={`${props.id}-rim`}>
						<path d="M0-200H120V104H60V120H120V150H0Z" />
					</clipPath>
				</defs>
				<path
					ref={(element) => {
						props.parts.backBand = element;
					}}
					d={strapPath(-1, 0)}
					fill="none"
					stroke="#000"
					stroke-width="22"
				/>
				<g
					ref={(element) => {
						props.parts.ring = element;
					}}
				>
					<g clip-path={`url(#${props.id}-rim)`}>
						<rect
							x="42.5"
							y="72.5"
							width="35"
							height="56"
							rx="12"
							fill="none"
							stroke="#948f8b"
							stroke-width="5"
						/>
					</g>
				</g>
				<path
					ref={(element) => {
						props.parts.frontBand = element;
					}}
					d={strapPath(1, 0)}
					fill="none"
					stroke="#161616"
					stroke-width="22"
				/>
				<path
					ref={(element) => {
						props.parts.fold = element;
					}}
					d="M49.5 86H70.5V91A4 4 0 0 1 66.5 95H53.5A4 4 0 0 1 49.5 91Z"
					fill="#161616"
				/>
			</svg>
		</div>
	);
}
