import { isAtRest, springStep, type Spring } from "./spring.ts";

/** How long the glide takes to catch up with the scroll, in seconds. */
const RESPONSE = 0.32;
/** A long gap between frames (a hidden tab) is treated as this long. */
const LONGEST_FRAME = 0.05;
const MS_PER_SECOND = 1000;

/**
 * Writes how far the reader has scrolled through `track` (0 to 1) onto it as
 * `--progress`, and marks it `data-live` so the layout CSS switches from the
 * static list to the scroll-driven stage. The value glides after the real
 * scroll on a critically damped spring, so the motion is continuous and eases
 * out of every wheel tick instead of stepping with it. Does nothing when
 * motion is reduced. Returns the cleanup. `response` is how long the glide
 * takes to settle (seconds; longer feels softer). A `lead` (in screens) starts the
 * progress that much before the track reaches the top, for stages whose first
 * words should already be arriving as the stage scrolls into view. `onProgress`
 * hears each written value.
 */
export function trackProgress(
	track: HTMLElement,
	options: {
		lead?: number;
		response?: number;
		onProgress?: ((progress: number) => void) | undefined;
	} = {}
) {
	const { lead = 0, response = RESPONSE, onProgress } = options;
	if (!matchMedia("(prefers-reduced-motion: no-preference)").matches)
		return () => {};
	let frame = 0;
	let target = 0;
	let spring: Spring = { value: 0, velocity: 0 };
	let last = 0;
	function write() {
		track.style.setProperty("--progress", String(spring.value));
		onProgress?.(spring.value);
	}
	function measure() {
		const { top, height } = track.getBoundingClientRect();
		target = progressOf(top, height, innerHeight, lead);
	}
	function glide(now: number) {
		const seconds = Math.min((now - last) / MS_PER_SECOND, LONGEST_FRAME);
		last = now;
		spring = springStep(spring, target, seconds, response);
		if (isAtRest(spring, target)) {
			spring = { value: target, velocity: 0 };
			frame = 0;
		} else frame = requestAnimationFrame(glide);
		write();
	}
	function onScroll() {
		measure();
		if (frame) return;
		last = performance.now();
		frame = requestAnimationFrame(glide);
	}
	function onResize() {
		measure();
		spring = { value: target, velocity: 0 };
		write();
	}
	track.dataset.live = "";
	measure();
	spring = { value: target, velocity: 0 };
	write();
	addEventListener("scroll", onScroll, { passive: true });
	addEventListener("resize", onResize);
	return () => {
		cancelAnimationFrame(frame);
		removeEventListener("scroll", onScroll);
		removeEventListener("resize", onResize);
		delete track.dataset.live;
	};
}

/** Pure part, for tests: the clamped progress for a track's geometry. */
export function progressOf(
	top: number,
	height: number,
	viewport: number,
	lead = 0
) {
	const head = viewport * lead;
	const travel = height - viewport + head;
	return travel > 0 ? Math.min(1, Math.max(0, (head - top) / travel)) : 0;
}
