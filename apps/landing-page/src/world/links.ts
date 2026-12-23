/* oxlint-disable no-magic-numbers -- animation tuning: timings, sizes and alphas */
import { origins } from "./cities.ts";

export type Point = { x: number; y: number };
/**
 * One mark the map draws, in canvas pixels: a line from `from` to `to` (a
 * dot when they are the same point) `radius` wide on each side, or, when
 * `ring` is above 0, a ring that wide drawn `radius` out from it.
 */
export type Shape = {
	from: Point;
	to: Point;
	radius: number;
	ring: number;
	alpha: number;
};

/** How many connections are alive at once, and how long each one lasts. */
export const SLOTS = 5;
export const LIFE_MS = 3400;
const SEGMENTS = 32;
const BOW = 0.28;
const LINE_WIDTH = 1.6;
const RING_WIDTH = 1.5;
const FAINTEST = 0.01;

/** A number from two whole numbers that looks random but is always the same for the same two. */
function scramble(first: number, second: number) {
	let hash = Math.imul(first + 1, 2654435761) ^ Math.imul(second + 1, 40503);
	hash = Math.imul(hash ^ (hash >>> 15), 2246822519);
	return ((hash ^ (hash >>> 13)) >>> 0) / 2 ** 32;
}

/** Which origin a slot connects from in its `round`-th life, and how far through that life `time` is. */
export function linkAt(slot: number, time: number, count = origins.length) {
	const shifted = time + (slot * LIFE_MS) / SLOTS;
	const round = Math.floor(shifted / LIFE_MS);
	const origin = Math.floor(scramble(slot, round) * count);
	return { origin, phase: (shifted % LIFE_MS) / LIFE_MS };
}

function span(value: number, from: number, to: number) {
	return Math.min(1, Math.max(0, (value - from) / (to - from)));
}

function ease(value: number) {
	return value * value * (3 - 2 * value);
}

function bezier(from: Point, control: Point, to: Point, along: number): Point {
	const rest = 1 - along;
	return {
		x:
			rest * rest * from.x +
			2 * rest * along * control.x +
			along * along * to.x,
		y:
			rest * rest * from.y +
			2 * rest * along * control.y +
			along * along * to.y,
	};
}

function ring(shapes: Shape[], at: Point, radius: number, alpha: number) {
	if (alpha > FAINTEST)
		shapes.push({ from: at, to: at, radius, ring: RING_WIDTH, alpha });
}

function dot(shapes: Shape[], at: Point, radius: number, alpha: number) {
	if (alpha > FAINTEST)
		shapes.push({ from: at, to: at, radius, ring: 0, alpha });
}

/** The line behind a comet: short pieces that grow stronger toward its head. */
function trail(
	shapes: Shape[],
	curve: { from: Point; control: Point; to: Point },
	reach: { tail: number; head: number; life: number }
) {
	const { from, control, to } = curve;
	const { tail, head, life } = reach;
	if (head <= tail) return;
	let start = bezier(from, control, to, tail);
	for (let piece = 0; piece < SEGMENTS; piece++) {
		const end = bezier(
			from,
			control,
			to,
			tail + ((head - tail) * (piece + 1)) / SEGMENTS
		);
		const alpha = ((piece + 1) / SEGMENTS) * 0.75 * life;
		if (alpha > FAINTEST)
			shapes.push({
				from: start,
				to: end,
				radius: LINE_WIDTH / 2,
				ring: 0,
				alpha,
			});
		start = end;
	}
}

/** How much of a connection's origin mark shows `phase` of the way through its life: in quickly, out at the end. */
function presenceOf(phase: number) {
	return Math.min(span(phase, 0, 0.08), 1 - span(phase, 0.85, 1));
}

/** How much the mark of `origin` shows at `time` (0 to 1): the strongest of the slots connecting from it. */
export function presenceAt(origin: number, time: number, count: number) {
	let strongest = 0;
	for (let slot = 0; slot < SLOTS; slot++) {
		const link = linkAt(slot, time, count);
		if (link.origin === origin)
			strongest = Math.max(strongest, presenceOf(link.phase));
	}
	return strongest;
}

/** One connection in one moment: a comet runs in to Zurich, trailing a fading line, then the line lets go. */
function connection(
	shapes: Shape[],
	ends: { from: Point; to: Point },
	phase: number,
	look: { visible: number; size: number }
) {
	const { visible, size } = look;
	const { from, to } = ends;
	const control = {
		x: (from.x + to.x) / 2,
		y: (from.y + to.y) / 2 - Math.hypot(to.x - from.x, to.y - from.y) * BOW,
	};
	const head = ease(span(phase, 0.04, 0.55));
	const tail = ease(span(phase, 0.3, 0.85));
	const life = presenceOf(phase) * visible;
	dot(shapes, from, 3 * size, life);
	ring(
		shapes,
		from,
		(3 + 14 * span(phase, 0, 0.4)) * size,
		(1 - span(phase, 0, 0.4)) * 0.5 * visible
	);
	trail(shapes, { from, control, to }, { tail, head, life });
	if (phase < 0.55)
		dot(shapes, bezier(from, control, to, head), 2.6 * size, life);
	const arrival = span(phase, 0.55, 0.9);
	ring(
		shapes,
		to,
		(4 + 16 * arrival) * size,
		(1 - arrival) * 0.6 * visible * span(phase, 0.55, 0.57)
	);
}

const PULSE_MS = 2600;

/** Zurich itself: a steady dot with a slow ring that spreads from it. */
export function homeShapes(at: Point, time: number, size = 1): Shape[] {
	const shapes: Shape[] = [];
	const spread = (time % PULSE_MS) / PULSE_MS;
	dot(shapes, at, 4.5 * size, 1);
	ring(shapes, at, (6 + 18 * spread) * size, (1 - spread) * 0.45);
	return shapes;
}

/** Every live connection from `places` (on the canvas) coming in to `here`, at `time`. */
export function linkShapes(
	set: { places: readonly Point[]; here: Point },
	time: number,
	look: { visible: number; size: number }
): Shape[] {
	const shapes: Shape[] = [];
	if (look.visible <= 0) return shapes;
	for (let slot = 0; slot < SLOTS; slot++) {
		const { origin, phase } = linkAt(slot, time, set.places.length);
		connection(
			shapes,
			{ from: set.places[origin], to: set.here },
			phase,
			look
		);
	}
	return shapes;
}
