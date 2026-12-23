import { Dynamic } from "solid-js/web";

/**
 * Pictograms for the space groups: square corners, one bold white shape and
 * quieter grey ones beside it. Decorative: the words next to them say it all.
 */
export type SpaceIconName = "build" | "idea" | "own";

const STROKE = 3;

/** Everything to build, around the clock: a laptop on a desk, a clock and a coffee. */
function Build() {
	return (
		<>
			<rect x="4" y="14" width="34" height="24" />
			<path class="quiet fill" d="M1 44H41V51H1Z" />
			<g class="quiet">
				<rect x="46" y="6" width="14" height="14" />
				<path d="M53 9V13H56" />
				<rect x="47" y="31" width="11" height="15" />
				<path d="M58 34H61V42H58" />
			</g>
		</>
	);
}

/** Industry agnostic: a round lightbulb with a screw base and quiet rays. */
function Idea() {
	return (
		<>
			<path d="M24 40A16 16 0 1 1 40 40V46H24Z" />
			<path d="M26 52H38M29 58H35" />
			<g class="quiet">
				<path d="M6 26H11M53 26H58M12 8L16 12M52 8L48 12" />
				<path d="M28 40V32L32 28L36 32V40" />
			</g>
		</>
	);
}

/** No equity, no fees, no program: a square key, all yours. */
function Own() {
	return (
		<>
			<rect class="quiet" x="6" y="6" width="24" height="24" />
			<rect x="14" y="14" width="24" height="24" />
			<path d="M38 26H58M50 26V38M58 26V34" />
		</>
	);
}

const drawings = { build: Build, idea: Idea, own: Own };

export function SpaceIcon(props: { name: SpaceIconName; class?: string }) {
	return (
		<svg
			class={props.class}
			viewBox="0 0 64 64"
			fill="none"
			stroke="currentColor"
			stroke-width={STROKE}
			aria-hidden="true"
		>
			<Dynamic component={drawings[props.name]} />
		</svg>
	);
}
