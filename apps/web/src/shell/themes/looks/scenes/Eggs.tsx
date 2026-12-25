import { createSignal, For, onCleanup, onMount, type JSX } from "solid-js";

import type { Stage, Surface } from "../../engine/look.ts";

import { isInside } from "./inside.ts";
import styles from "./scenes.module.scss";

const COLOURS = ["#f29bb2", "#8fc9e8", "#f7d25c", "#a9d18e", "#c9a3e0"];
const ACROSS_FIRST = 0.72;
const ACROSS_SECOND = 0.3;
const ACROSS_THIRD = 0.55;
const ACROSS_FOURTH = 0.8;
const ACROSS_FIFTH = 0.12;
/** Where along a card each egg stands, as a share of its width. */
const ACROSS = [
	ACROSS_FIRST,
	ACROSS_SECOND,
	ACROSS_THIRD,
	ACROSS_FOURTH,
	ACROSS_FIFTH,
];
/** An egg stands this far above the card's top edge: its height less a little. */
const STAND_ABOVE = 41;
/** An egg hides when its card's top is this near the clip edge. */
const CLIP_MARGIN = 4;

/** Where an egg stands on a card, in the stage's coordinates. */
function spotOf(card: Surface, index: number): { left: number; top: number } {
	return {
		left: card.x + card.width * (ACROSS[index] ?? 0),
		top: card.y - STAND_ABOVE,
	};
}

function isHidden(card: Surface): boolean {
	return card.y < card.clipTop + CLIP_MARGIN || card.y > card.clipBottom;
}

/** One egg: a chick under its shell, and the lid that comes off when cracked. */
function EggArt(props: { colour: string }): JSX.Element {
	return (
		<svg viewBox="0 0 26 34">
			<g class={styles.chick}>
				<circle cx="13" cy="14" r="8.5" fill="#ffd23f" />
				<path
					d="M11 6q2-5 3 0"
					fill="none"
					stroke="#e0a800"
					stroke-width="1.5"
				/>
				<circle cx="10" cy="12" r="1.3" fill="#222" />
				<circle cx="16" cy="12" r="1.3" fill="#222" />
				<path d="M11 14.5h4l-2 3z" fill="#e8751a" />
			</g>
			<g>
				<path
					d="M1 19l4-3 4 3 4-3 4 3 4-3 4 3c0 8-5 14-12 14S1 27 1 19z"
					fill={props.colour}
				/>
				<circle cx="8" cy="25" r="2" fill="#fff" />
				<circle cx="14" cy="28" r="2" fill="#fff" />
				<circle cx="19" cy="24" r="2" fill="#fff" />
			</g>
			<g class={styles.lid}>
				<path
					d="M1 19.5C1 12 5 1 13 1s12 11 12 18.5l-4-3-4 3-4-3-4 3-4-3z"
					fill={props.colour}
				/>
				<path
					d="M4 12l3-2 3 2 3-2 3 2 3-2 3 2"
					fill="none"
					stroke="#fff"
					stroke-width="2"
				/>
			</g>
		</svg>
	);
}

/** Eggs that stand on the cards and move with them. A press cracks one; a
 *  cracked egg stays cracked. They take no tab stop and are not read out. */
export function Eggs(props: { stage: Stage }): JSX.Element {
	const elements: (HTMLDivElement | undefined)[] = [];
	const [cracked, setCracked] = createSignal<readonly boolean[]>(
		COLOURS.map(() => false)
	);

	function place(): void {
		const cards = props.stage
			.surfaces()
			.filter((surface) => surface.isCard);
		COLOURS.forEach((_colour, index) => {
			const element = elements[index];
			if (!element) return;
			const card =
				cards.length > 0 ? cards[index % cards.length] : undefined;
			if (!card) {
				element.hidden = true;
				return;
			}
			const spot = spotOf(card, index);
			element.style.left = `${spot.left}px`;
			element.style.top = `${spot.top}px`;
			element.hidden = isHidden(card);
		});
	}

	function crack(index: number): void {
		setCracked((list) =>
			list.map((value, position) => value || position === index)
		);
	}

	onMount(() => {
		place();
		const stop = props.stage.onFreePress((x, y) => {
			elements.forEach((element, index) => {
				if (!element || element.hidden || !isInside(element, x, y))
					return;
				crack(index);
			});
		});
		onCleanup(props.stage.onSurfaces(place));
		onCleanup(stop);
	});

	return (
		<For each={COLOURS}>
			{(colour, index) => (
				<div
					class={styles.egg}
					aria-hidden="true"
					data-cracked={cracked()[index()] ? "" : undefined}
					ref={(element) => {
						elements[index()] = element;
					}}
				>
					<EggArt colour={colour} />
				</div>
			)}
		</For>
	);
}
