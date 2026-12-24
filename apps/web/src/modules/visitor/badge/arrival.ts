import { prefersReducedMotion } from "../../../lib/prefersReducedMotion.ts";

import type { StrapParts } from "./BadgeStrap.tsx";
import {
	type DropMotion,
	isAtRest,
	MAX_FRAME_SECONDS,
	restingAbove,
	advanceMotion,
	strapPath,
} from "./dropMotion.ts";

const MS_PER_SECOND = 1000;
const ANGLE_DECIMALS = 5;

/** The elements the arrival moves: the swinging root, the holder that drops,
 *  and the strap's parts. */
export type ArrivalParts = {
	swing: HTMLElement;
	hold: HTMLElement;
	strap: StrapParts;
};

/** Writes the motion to the DOM: the tilt, the drop, the ring, the fold and
 *  the two strap paths. No signal per frame. */
function drawArrival(parts: ArrivalParts, motion: DropMotion): void {
	const { swing, hold, strap } = parts;
	const drop = motion.y.toFixed(2);
	swing.style.transform = `rotate(${motion.a.toFixed(ANGLE_DECIMALS)}rad)`;
	hold.style.transform = `translateY(${drop}px)`;
	if (strap.ring) strap.ring.style.transform = `translateY(${drop}px)`;
	if (strap.fold) strap.fold.style.transform = `translateY(${drop}px)`;
	strap.backBand?.setAttribute("d", strapPath(-1, motion.y));
	strap.frontBand?.setAttribute("d", strapPath(1, motion.y));
}

/** Runs the arrival once both elements are mounted. Returns the cleanup. */
export function runArrival(
	parts: Partial<ArrivalParts> & { strap: StrapParts }
): () => void {
	const { swing, hold, strap } = parts;
	if (!swing || !hold || prefersReducedMotion()) {
		return () => null;
	}
	return startArrival({ swing, hold, strap });
}

/** Runs the arrival on animation frames, in steps of at most 50 ms per frame.
 *  A field's focus calms it at once. Returns the cleanup that stops it.
 *  With reduced motion, or no frames, the badge just hangs at rest. */
function startArrival(parts: ArrivalParts): () => void {
	const motion = restingAbove();
	function calm(): void {
		motion.calm = true;
	}
	parts.swing.addEventListener("focusin", calm);
	let last = performance.now();
	let frame = 0;
	function tick(now: number): void {
		const seconds = Math.min(
			MAX_FRAME_SECONDS,
			(now - last) / MS_PER_SECOND
		);
		last = now;
		advanceMotion(motion, seconds);
		drawArrival(parts, motion);
		if (!isAtRest(motion)) {
			frame = requestAnimationFrame(tick);
		}
	}
	drawArrival(parts, motion);
	frame = requestAnimationFrame(tick);
	return function stop(): void {
		cancelAnimationFrame(frame);
		parts.swing.removeEventListener("focusin", calm);
	};
}
