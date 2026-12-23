/* oxlint-disable no-magic-numbers -- the cubic ease-in-out curve is written as its formula */
/** How long the page must rest before the magnet pulls, in milliseconds. */
const SETTLE_MS = 120;
/** How far from a stop the magnet still reaches, as a share of the screen height. */
const REACH = 0.35;

/**
 * Where a page resting at `position` is pulled to: the nearest of `stops`
 * within `reach`, or nothing. Past the last stop it lets go, so the bottom of
 * the page stays reachable.
 */
export function magnetStop(position: number, stops: number[], reach: number) {
	const last = stops.at(-1);
	if (last === undefined || position > last) return;
	const near = stops
		.map((stop) => ({ stop, distance: Math.abs(stop - position) }))
		.filter(({ distance }) => distance > 0 && distance <= reach)
		.toSorted((left, right) => left.distance - right.distance)
		.at(0);
	return near?.stop;
}

/** The glide's length: at least this long, in milliseconds. */
const GLIDE_MIN_MS = 450;
/** Longer pulls take longer, by this many milliseconds per screen travelled. */
const GLIDE_MS_PER_SCREEN = 600;
const GLIDE_MAX_MS = 1100;
const HALF = 0.5;

/** Ease in and ease out: a slow start, a quick middle and a slow landing (0 to 1 in, 0 to 1 out). */
export function easeInOut(progress: number) {
	return progress < HALF
		? 4 * progress ** 3
		: 1 - (-2 * progress + 2) ** 3 / 2;
}

/** How long a glide over `distance` pixels takes on a screen `viewport` tall. */
export function glideDuration(distance: number, viewport: number) {
	return Math.min(
		GLIDE_MAX_MS,
		GLIDE_MIN_MS + (Math.abs(distance) / viewport) * GLIDE_MS_PER_SCREEN
	);
}

/**
 * Makes the page rest on the finale: once scrolling stops near where it
 * fills the screen, the page glides the rest of the way. Does nothing when motion is
 * reduced or the finale is not pinned. Returns the cleanup.
 */
export function magnet(track: HTMLElement) {
	if (!matchMedia("(prefers-reduced-motion: no-preference)").matches)
		return () => {};
	let timer = 0;
	let frame = 0;
	function pull() {
		if (!matchMedia("(width >= 58rem) and (height >= 40rem)").matches)
			return;
		const stops = [scrollY + track.getBoundingClientRect().top];
		const target = magnetStop(scrollY, stops, innerHeight * REACH);
		if (target !== undefined) glide(target);
	}
	function stop() {
		cancelAnimationFrame(frame);
		frame = 0;
	}
	function glide(target: number) {
		stop();
		const from = scrollY;
		const duration = glideDuration(target - from, innerHeight);
		const start = performance.now();
		function step(now: number) {
			const done = Math.min(1, (now - start) / duration);
			scrollTo({
				top: from + (target - from) * easeInOut(done),
				behavior: "instant",
			});
			frame = done < 1 ? requestAnimationFrame(step) : 0;
		}
		frame = requestAnimationFrame(step);
	}
	function onScroll() {
		if (frame) return;
		clearTimeout(timer);
		timer = window.setTimeout(pull, SETTLE_MS);
	}
	// The reader taking over (wheel, touch or keys) ends the glide at once.
	function takeOver() {
		stop();
	}
	addEventListener("scroll", onScroll, { passive: true });
	addEventListener("wheel", takeOver, { passive: true });
	addEventListener("touchstart", takeOver, { passive: true });
	addEventListener("keydown", takeOver);
	return () => {
		stop();
		clearTimeout(timer);
		removeEventListener("wheel", takeOver);
		removeEventListener("touchstart", takeOver);
		removeEventListener("keydown", takeOver);
		removeEventListener("scroll", onScroll);
	};
}
