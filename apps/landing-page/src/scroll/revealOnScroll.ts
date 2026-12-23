/** The smallest share of the element the observer reports, so any sliver counts. */
const ANY_SLIVER = 0.01;

/** What the observer reports for the element, reduced to what the decision needs. */
type Sighting = {
	ratio: number;
	isBelow: boolean;
};

/**
 * What an entrance does for a sighting: play once any of the element shows
 * above the bottom 15% of the screen;
 * rewind once it is wholly off screen below the reader, so scrolling down to it
 * again replays it; otherwise leave it as it is (an element scrolled past
 * upward keeps its finished entrance).
 */
export function entranceFor(sighting: Sighting) {
	if (sighting.ratio > 0) return "play";
	if (sighting.ratio === 0 && sighting.isBelow) return "rewind";
	return "keep";
}

/** True while the element's own entrance is moving it, so where it is now is not where it rests. */
function isEntering(element: HTMLElement) {
	return element
		.getAnimations()
		.some((animation) => animation.playState === "running");
}

/**
 * Arms `element` for an entrance (`data-armed`) and plays it (`data-in`) each
 * time the reader scrolls down to it. The CSS hides the armed parts until
 * then, so without script, or with reduced motion, the content simply shows.
 * Returns the cleanup.
 */
export function revealOnScroll(element: HTMLElement) {
	if (
		typeof IntersectionObserver === "undefined" ||
		!matchMedia("(prefers-reduced-motion: no-preference)").matches
	)
		return () => {};
	element.dataset.armed = "";
	const watcher = new IntersectionObserver(
		(entries) => {
			for (const entry of entries) {
				const action = entranceFor({
					ratio: entry.intersectionRatio,
					isBelow:
						entry.boundingClientRect.top >
						(entry.rootBounds?.top ?? 0),
				});
				if (action === "play") element.dataset.in = "";
				if (action === "rewind" && !isEntering(element))
					delete element.dataset.in;
			}
		},
		{ rootMargin: "0px 0px -15% 0px", threshold: [0, ANY_SLIVER] }
	);
	watcher.observe(element);
	return () => {
		watcher.disconnect();
		delete element.dataset.armed;
		delete element.dataset.in;
	};
}
