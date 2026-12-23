import { worldOfTiers } from "./mapStage.ts";
import { progressAtWorld, type Timeline } from "./timeline.ts";

/** How far in the tiers are when each one is up: the sponsors, then the event partners. */
const SPONSORS_UP = 0.5;
const TIERS_WHEN_UP = [SPONSORS_UP, 1];
/** A tier at least this opaque can be read, so the page stays where it is. */
const READABLE = 0.8;

/**
 * Where on the page the stage shows a tier. `top` and `height` are the
 * track's, `viewport` is the screen's height.
 */
export function scrollForTier(
	tier: number,
	track: { top: number; height: number },
	viewport: number,
	timeline: Timeline
) {
	const progress = progressAtWorld(
		worldOfTiers(TIERS_WHEN_UP[tier]),
		timeline
	);
	return track.top + progress * (track.height - viewport);
}

/**
 * The partners show only late in the pinned scroll. When the focus reaches one
 * that is not up yet, the page scrolls to where its tier is, so a keyboard
 * reader sees what they are on. Returns the cleanup.
 */
export function followFocus(track: HTMLElement, timeline: () => Timeline) {
	let frame = 0;
	function onFocus(event: FocusEvent) {
		if (
			track.dataset.live === undefined ||
			!(event.target instanceof Element)
		)
			return;
		const group = event.target.closest<HTMLElement>("[data-partner-tier]");
		if (!group || Number(getComputedStyle(group).opacity) >= READABLE)
			return;
		const tier = Number(group.dataset.partnerTier);
		// After the browser's own scroll to the focused link, which knows nothing of the stage.
		cancelAnimationFrame(frame);
		frame = requestAnimationFrame(() => {
			const { top, height } = track.getBoundingClientRect();
			scrollTo({
				top: scrollForTier(
					tier,
					{ top: scrollY + top, height },
					innerHeight,
					timeline()
				),
				behavior: "instant",
			});
		});
	}
	track.addEventListener("focusin", onFocus);
	return () => {
		cancelAnimationFrame(frame);
		track.removeEventListener("focusin", onFocus);
	};
}
