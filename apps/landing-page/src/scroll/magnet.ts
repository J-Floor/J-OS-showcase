/* oxlint-disable no-magic-numbers -- the cubic ease-in-out curve is written as its formula */
import {
	initialState,
	type MagnetEffect,
	type MagnetEvent,
	transition,
} from "./magnetMachine.ts";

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

/** Where the finale pulls the page to from here, if it is pinned and near. */
function targetOf(track: HTMLElement) {
	if (!matchMedia("(width >= 58rem) and (height >= 40rem)").matches) return;
	const stops = [scrollY + track.getBoundingClientRect().top];
	return magnetStop(scrollY, stops, innerHeight * REACH);
}

/** Moves the page to `target` over a few frames, then calls `onArrival`. Returns how to stop it. */
function glideTo(target: number, onArrival: () => void) {
	const from = scrollY;
	const duration = glideDuration(target - from, innerHeight);
	const start = performance.now();
	let frame = requestAnimationFrame(step);
	function step(now: number) {
		const done = Math.min(1, Math.max(0, (now - start) / duration));
		scrollTo({
			top: from + (target - from) * easeInOut(done),
			behavior: "instant",
		});
		if (done < 1) frame = requestAnimationFrame(step);
		else onArrival();
	}
	return () => {
		cancelAnimationFrame(frame);
	};
}

/** Runs the magnet's machine: `send` it what happens, and `stop` whatever it is doing. */
function createMagnet(track: HTMLElement) {
	let state = initialState;
	let timer = 0;
	let stopGlide: (() => void) | undefined;
	function run(effect: MagnetEffect) {
		if (effect.type === "startGlide")
			stopGlide = glideTo(effect.target, () => {
				send({ type: "arrived" });
			});
		else if (effect.type === "stopGlide") stopGlide?.();
		else clearTimeout(timer);
		if (effect.type === "startWait")
			timer = window.setTimeout(() => {
				send({ type: "rested", target: targetOf(track) });
			}, SETTLE_MS);
	}
	function send(event: MagnetEvent) {
		const step = transition(state, event);
		state = step.state;
		step.effects.forEach(run);
	}
	function stop() {
		clearTimeout(timer);
		stopGlide?.();
	}
	return { send, stop };
}

/**
 * Makes the page rest on the finale: once scrolling stops near where it
 * fills the screen, the page glides the rest of the way. It never moves a page
 * the reader holds, by touch or by the scrollbar. Does nothing when motion is
 * reduced or the finale is not pinned. Returns the cleanup.
 */
export function magnet(track: HTMLElement) {
	if (!matchMedia("(prefers-reduced-motion: no-preference)").matches)
		return () => {};
	const { send, stop } = createMagnet(track);
	const listening = new AbortController();
	function on(names: (keyof WindowEventMap)[], event: MagnetEvent) {
		for (const name of names)
			addEventListener(
				name,
				() => {
					send(event);
				},
				{ passive: true, signal: listening.signal }
			);
	}
	on(["scroll"], { type: "scrolled" });
	on(["wheel", "keydown"], { type: "tookOver" });
	on(["touchstart", "mousedown"], { type: "grabbed" });
	on(["touchend", "touchcancel", "mouseup"], { type: "released" });
	// Letting go of the scrollbar may send no `mouseup`; the next move without a button tells.
	addEventListener(
		"mousemove",
		({ buttons }) => {
			if (buttons === 0) send({ type: "released" });
		},
		{ passive: true, signal: listening.signal }
	);
	return () => {
		stop();
		listening.abort();
	};
}
