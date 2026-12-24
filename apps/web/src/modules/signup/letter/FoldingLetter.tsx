import {
	createSignal,
	For,
	type JSX,
	onCleanup,
	onMount,
	Show,
} from "solid-js";

import { prefersReducedMotion } from "../../../lib/prefersReducedMotion.ts";
import type { SheetBox } from "../submissionMachine.ts";

import { type Fold, foldLetter, LOWERED } from "./foldGeometry.ts";
import styles from "./FoldingLetter.module.scss";

/**
 * How long the envelope's turn takes, in milliseconds. The SCSS animations read
 * it as --turn. The keyframe percentages in FoldingLetter.module.scss are shares
 * of this, and SignUp.module.scss shows the copy at 3.9s, so it ends with the turn.
 */
const TURN_MS = 4400;
const PERCENT = 100;
/** Copies of the letter may take a while to mount and paint, especially on a phone. */
const SLACK_MS = 1500;
/** If the turn's end never arrives (a background tab, an old browser), move on anyway. */
const GIVE_UP_AFTER_MS = TURN_MS + SLACK_MS;

type FoldingLetterProps = {
	/** Where the sheet was on screen when it was accepted. */
	sheet: SheetBox;
	/** Draws one copy of the letter. */
	letter: () => JSX.Element;
	/** The address side of the envelope. */
	envelope: JSX.Element;
	onFolded: () => void;
};

function px(value: number): string {
	return `${value}px`;
}

function ms(value: number): string {
	return `${value}ms`;
}

/**
 * The letter folds up from its bottom panel by panel, slides into the
 * envelope, and the envelope turns to show its address side. `onFolded` runs
 * once, when the turn ends (or at once with reduced motion).
 */
export function FoldingLetter(props: FoldingLetterProps): JSX.Element {
	let root!: HTMLDivElement;
	const [fold, setFold] = createSignal<Fold>();
	let timer: ReturnType<typeof setTimeout> | undefined;
	let hasFinished = false;

	function finish(): void {
		if (hasFinished) return;
		hasFinished = true;
		clearTimeout(timer);
		props.onFolded();
	}

	onMount(() => {
		// Reduced motion mounts no copy of the letter at all.
		if (prefersReducedMotion()) {
			finish();
			return;
		}
		window.scrollTo(0, 0);
		const box = root.getBoundingClientRect();
		const geometry = foldLetter(props.sheet, box, {
			width: document.documentElement.clientWidth,
			height: window.innerHeight,
		});
		// Nothing to fold (a sheet or envelope with no size): finish at once.
		if (geometry === undefined) {
			finish();
			return;
		}
		setFold(geometry);
		timer = setTimeout(finish, GIVE_UP_AFTER_MS);
	});
	onCleanup(() => {
		clearTimeout(timer);
	});

	return (
		<div
			ref={root}
			class={styles.envelope}
			classList={{ [styles.playing]: fold() !== undefined }}
			style={{
				"--turn": ms(TURN_MS),
				"--lowered": `${LOWERED * PERCENT}%`,
			}}
		>
			<div
				class={styles.turn}
				onAnimationEnd={(event) => {
					if (event.target === event.currentTarget) finish();
				}}
			>
				<Show when={fold()} keyed>
					{(current) => <Back fold={current} letter={props.letter} />}
				</Show>
				<div class={styles.front}>{props.envelope}</div>
			</div>
		</div>
	);
}

/** The side of the envelope the letter goes into: moving parts, all inert. */
function Back(props: { fold: Fold; letter: () => JSX.Element }): JSX.Element {
	return (
		<div class={styles.back} aria-hidden="true" inert>
			<div class={styles.lining} />
			<div class={styles.flap} />
			<div
				class={styles.folded}
				style={{
					"--sheet-width": px(props.fold.sheet.width),
					"--sheet-height": px(props.fold.sheet.height),
					"--from": props.fold.stops.start,
					"--fit": props.fold.stops.whole,
					"--above": props.fold.stops.above,
					"--inside": props.fold.stops.inside,
				}}
			>
				<For each={props.fold.panels}>
					{(panel, index) => (
						<div
							class={styles.panel}
							classList={{
								[styles.still]: !panel.folds,
								[styles.leaves]: panel.leaves,
							}}
							style={{
								"--panel-top": px(panel.top),
								"--panel-height": px(props.fold.panelHeight),
								"--panel-z": String(index() + 1),
								"--panel-each": ms(panel.lasts),
								"--panel-start": ms(panel.startsAt),
							}}
						>
							<div
								class={styles.copy}
								style={{
									"--copy-shift": px(-panel.top),
									"--copy-blank": ms(panel.hidesAt),
								}}
							>
								{props.letter()}
							</div>
						</div>
					)}
				</For>
			</div>
			<div class={styles.pocket} />
		</div>
	);
}
