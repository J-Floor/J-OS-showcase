import {
	createContext,
	createSignal,
	onCleanup,
	onMount,
	type Accessor,
	type JSX,
} from "solid-js";

import { PHONE_QUERY } from "./breakpoints.ts";
import { trackProgress } from "./scroll/trackProgress.ts";
import styles from "./Website.module.scss";

/** Screens of scroll before the stage pins, so its first words arrive as it scrolls in. */
const LEAD = 0.5;
/** A phone has no gap above the mission, so its words start arriving as soon as the stage shows. */
const PHONE_LEAD = 1;
/** A softer glide than the story's, so the mission settles into place. */
const RESPONSE = 0.6;
/** Where in the pinned scroll (0 to 1) the figures start to appear. */
export const FIGURES_AT = 0.62;

/** True once the figures have started to appear, so their numbers can start counting. */
export const FiguresShown = createContext<Accessor<boolean>>(() => false);

/**
 * Holds the mission on one full screen while the reader scrolls: the page
 * stops here and the words arrive one after another, then scrolling goes on.
 * Without scroll motion (reduced motion, no script, print) it is plain content.
 */
export function MissionPin(props: { children: JSX.Element }) {
	let track!: HTMLDivElement;
	let stop: (() => void) | undefined;
	const [areShown, setShown] = createSignal(false);
	onMount(() => {
		stop = trackProgress(track, {
			lead: matchMedia(PHONE_QUERY).matches ? PHONE_LEAD : LEAD,
			response: RESPONSE,
			onProgress: (progress) => {
				if (progress >= FIGURES_AT) setShown(true);
			},
		});
	});
	onCleanup(() => {
		stop?.();
	});
	return (
		<div ref={track} class={styles.missionTrack}>
			<div class={styles.missionPin}>
				<FiguresShown.Provider value={areShown}>
					{props.children}
				</FiguresShown.Provider>
			</div>
		</div>
	);
}
