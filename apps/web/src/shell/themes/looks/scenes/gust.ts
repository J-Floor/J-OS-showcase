/** One gust: a head that wanders on the wind and now and then flies a full
 *  loop, and a tail that follows the head's path for a short time. */
import { FULL_TURN } from "../../../../lib/fullTurn.ts";
import { randomBetween } from "../../../../lib/randomBetween.ts";
import type { Size } from "../../engine/size.ts";

/** A point on the path: x, y, and the age of the gust when it was there. */
type Point = [x: number, y: number, age: number];

export type Gust = {
	x: number;
	y: number;
	dir: number;
	age: number;
	wait: number;
	phase: number;
	frequency: number;
	speed: number;
	turn: number;
	loopAt: number;
	radius: number;
	side: number;
	headingBeforeLoop: number;
	tail: Point[];
	gone: boolean;
};

const HALF = 0.5;
/** How long, in seconds, the tail keeps the path behind the head. */
const TAIL_SECONDS = 1.1;
/** A loop turns this far (radians, a little over a full circle). */
/** The head turns to the left this often: most loops go one way. */
const LEFT_LOOP_CHANCE = 0.75;
const LOOP_DONE_RADIANS = 1e-6;
const GUST_START_X = -20;
const OFF_EDGE_MARGIN = 30;
const WAIT_MIN = 0.1;
const WAIT_MAX = 1.4;
const PHASE_MAX = 6;
const FREQUENCY_MIN = 1.3;
const FREQUENCY_MAX = 2.2;
const SPEED_MIN = 300;
const SPEED_MAX = 420;
const FIRST_LOOP_MIN = 0.3;
const FIRST_LOOP_MAX = 1.1;
const LOOP_RADIUS_MIN = 18;
const LOOP_RADIUS_MAX = 36;
const NEXT_LOOP_MIN = 0.7;
const NEXT_LOOP_MAX = 1.6;
const HEAD_TOP_SHARE = 0.08;
const HEAD_BOTTOM_SHARE = 0.9;
/** The share of the screen height near each edge where the head turns back. */
const EDGE_BAND = 0.08;
const EDGE_PULL = 0.5;
const WANDER = 0.55;
const STEER_RATE = 6;
const TURN_RATE = 0.8;
/** The front of the trail starts at this share of it. */
const FRONT_SHARE = 0.45;
const EMPTY_PATH = "M-9-9";
/** The reduced-motion picture: this many frames, at this many a second. */
const STILL_FRAMES = 100;
const FRAMES_A_SECOND = 60;
const STILL_FRAME_SECONDS = 1 / FRAMES_A_SECOND;

/** Sends a gust off: at the left edge, or anywhere on the screen when `isFirst`. */
function blow(gust: Gust, field: Size, isFirst: boolean): void {
	gust.x = isFirst
		? randomBetween(-field.width * HALF, field.width * HALF)
		: GUST_START_X;
	gust.y = field.height * randomBetween(HEAD_TOP_SHARE, HEAD_BOTTOM_SHARE);
	gust.dir = 0;
	gust.age = 0;
	gust.wait = isFirst ? 0 : randomBetween(WAIT_MIN, WAIT_MAX);
	gust.phase = randomBetween(0, PHASE_MAX);
	gust.frequency = randomBetween(FREQUENCY_MIN, FREQUENCY_MAX);
	gust.speed = randomBetween(SPEED_MIN, SPEED_MAX);
	gust.turn = 0;
	gust.loopAt = randomBetween(FIRST_LOOP_MIN, FIRST_LOOP_MAX);
	gust.tail = [];
	gust.gone = false;
}

export function createGust(field: Size): Gust {
	const gust: Gust = {
		x: 0,
		y: 0,
		dir: 0,
		age: 0,
		wait: 0,
		phase: 0,
		frequency: 0,
		speed: 0,
		turn: 0,
		loopAt: 0,
		radius: 0,
		side: 1,
		headingBeforeLoop: 0,
		tail: [],
		gone: false,
	};
	blow(gust, field, true);
	return gust;
}

/** Moves the gust by `seconds`: it wanders, or flies its loop when one is due.
 *  Once it has left on the right and its tail has gone, it comes back from the
 *  left. */
export function stepGust(gust: Gust, seconds: number, field: Size): void {
	if (gust.wait > 0) {
		gust.wait -= seconds;
		return;
	}
	gust.age += seconds;
	if (!gust.gone) moveHead(gust, seconds, field);
	trimTail(gust);
	if (gust.gone && gust.tail.length === 0) blow(gust, field, false);
}

function moveHead(gust: Gust, seconds: number, field: Size): void {
	if (gust.turn === 0 && gust.age > gust.loopAt) startLoop(gust);
	if (gust.turn > 0) {
		loop(gust, seconds);
	} else {
		wander(gust, seconds, field);
	}
	gust.tail.push([gust.x, gust.y, gust.age]);
	if (gust.x > field.width + OFF_EDGE_MARGIN) gust.gone = true;
}

function trimTail(gust: Gust): void {
	while (gust.tail.length > 0 && gust.age - gust.tail[0][2] > TAIL_SECONDS) {
		gust.tail.shift();
	}
}

function startLoop(gust: Gust): void {
	gust.turn = FULL_TURN;
	gust.side = Math.random() < LEFT_LOOP_CHANCE ? -1 : 1;
	gust.radius = randomBetween(LOOP_RADIUS_MIN, LOOP_RADIUS_MAX);
	gust.headingBeforeLoop = gust.dir;
}

function loop(gust: Gust, seconds: number): void {
	const angle = Math.min(
		gust.turn,
		((gust.speed * TURN_RATE) / gust.radius) * seconds
	);
	gust.turn -= angle;
	gust.dir += angle * gust.side;
	gust.x += Math.cos(gust.dir) * gust.radius * angle;
	gust.y += Math.sin(gust.dir) * gust.radius * angle;
	if (gust.turn >= LOOP_DONE_RADIANS) return;
	gust.turn = 0;
	gust.dir = gust.headingBeforeLoop;
	gust.loopAt = gust.age + randomBetween(NEXT_LOOP_MIN, NEXT_LOOP_MAX);
}

/** The pull that turns the head back from a top or bottom edge. */
function edgePull(y: number, height: number): number {
	if (y < height * EDGE_BAND) return EDGE_PULL;
	if (y > height * (1 - EDGE_BAND)) return -EDGE_PULL;
	return 0;
}

function wander(gust: Gust, seconds: number, field: Size): void {
	const want =
		Math.sin(gust.age * gust.frequency + gust.phase) * WANDER +
		edgePull(gust.y, field.height);
	gust.dir += (want - gust.dir) * Math.min(1, STEER_RATE * seconds);
	gust.x += Math.cos(gust.dir) * gust.speed * seconds;
	gust.y += Math.sin(gust.dir) * gust.speed * seconds;
}

/** The whole trail, and the front part of it, as SVG path data. */
export function gustPaths(gust: Gust): { trail: string; front: string } {
	return {
		trail: line(gust.tail),
		front: line(
			gust.tail.slice(Math.floor(gust.tail.length * FRONT_SHARE))
		),
	};
}

function line(points: readonly Point[]): string {
	if (points.length <= 1) return EMPTY_PATH;
	return (
		"M" +
		points
			.map((point) => `${point[0].toFixed(1)} ${point[1].toFixed(1)}`)
			.join("L")
	);
}

/** Runs a gust on for a fixed number of frames, so that a still picture shows
 *  it part way across the screen. */
export function settleGust(gust: Gust, field: Size): void {
	gust.x = randomBetween(0, field.width * HALF);
	for (let frame = 0; frame < STILL_FRAMES; frame += 1) {
		stepGust(gust, STILL_FRAME_SECONDS, field);
	}
}
