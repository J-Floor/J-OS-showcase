/** The bats' flight, as plain numbers: a restless heading that jumps to a new
 *  course several times a second, and wings that beat from the shoulder. */
import { FULL_TURN } from "../../../../lib/fullTurn.ts";
import { randomBetween } from "../../../../lib/randomBetween.ts";
import type { Size } from "../../engine/size.ts";

export type Bat = {
	/** Half the drawn width, in pixels: the bat's size. */
	radius: number;
	x: number;
	y: number;
	/** The heading, in radians, and the heading it wants. */
	dir: number;
	want: number;
	/** The speed now, and the speed it is easing towards. */
	v: number;
	speed: number;
	turnAt: number;
	/** The wing beat's phase. */
	phase: number;
};

/** One bat per size: the drawn width of each is the bat width times its scale. */
const LARGEST_SCALE = 1;
const SECOND_SCALE = 0.8;
const THIRD_SCALE = 0.62;
const SMALLEST_SCALE = 0.5;
export const BAT_SCALES = [
	LARGEST_SCALE,
	SECOND_SCALE,
	THIRD_SCALE,
	SMALLEST_SCALE,
] as const;
export const BAT_WIDTH = 60;
const HALF = 0.5;
const SPAWN_X_FIRST = 0.2;
const SPAWN_X_STEP = 0.2;
const SPAWN_Y_FIRST = 0.2;
const SPAWN_Y_ALTERNATE = 0.18;
const FLOOR_SHARE = 0.7;
const TARGET_Y_FROM = 0.2;
const TARGET_Y_TO = 0.5;
const TARGET_X_FROM = 0.25;
const TARGET_X_TO = 0.75;
const BODY_BOB_SHARE = 0.14;
const VERTICAL_SQUASH = 0.75;
const CRUISE = 170;
const MARGIN = 50;
const TURN_RATE = 9;
const SPEED_RATE = 5;
const SPEED_MIN = 110;
const SPEED_MAX = 300;
const TURN_MIN = 0.18;
const TURN_MAX = 0.7;
const WANDER = 1.9;
const PHASE_MAX = 6;
const DIVE_CUTOFF = 0.6;
const DIVE_BEAT_RATE = 16;
const FLY_BEAT_RATE = 46;
const DIVE_BEAT = 0.45;
const FLY_BEAT = 1;
const REST_BEAT = 0.5;
const WING_ANGLE = 40;
const WING_FOLD = 0.32;
const TILT_DIVISOR = 11;

function clamp(value: number, low: number, high: number): number {
	return Math.min(high, Math.max(low, value));
}

export function createBats(bounds: Size): Bat[] {
	return BAT_SCALES.map((scale, index) => ({
		radius: (BAT_WIDTH * scale) / 2,
		x: bounds.width * (SPAWN_X_FIRST + index * SPAWN_X_STEP),
		y: bounds.height * (SPAWN_Y_FIRST + (index % 2) * SPAWN_Y_ALTERNATE),
		dir: randomBetween(0, FULL_TURN),
		want: randomBetween(0, FULL_TURN),
		v: CRUISE,
		speed: CRUISE,
		turnAt: 0,
		phase: randomBetween(0, PHASE_MAX),
	}));
}

function isOutside(bat: Bat, bounds: Size): boolean {
	return (
		bat.x < MARGIN ||
		bat.x > bounds.width - MARGIN ||
		bat.y < MARGIN ||
		bat.y > bounds.height * FLOOR_SHARE
	);
}

/** A heading from the bat towards a point in the middle of the page. */
function towardInside(bat: Bat, bounds: Size): number {
	return Math.atan2(
		bounds.height * randomBetween(TARGET_Y_FROM, TARGET_Y_TO) - bat.y,
		bounds.width * randomBetween(TARGET_X_FROM, TARGET_X_TO) - bat.x
	);
}

function turnDelta(want: number, direction: number): number {
	return Math.atan2(Math.sin(want - direction), Math.cos(want - direction));
}

function isDiving(bat: Bat): boolean {
	return Math.sin(bat.dir) > DIVE_CUTOFF;
}

/** Moves a bat by `dt` seconds. `time` is the time since the flight began. The
 *  centre never leaves the bounds. */
export function stepBat(
	bat: Bat,
	dt: number,
	time: number,
	bounds: Size
): void {
	if (time > bat.turnAt) {
		bat.turnAt = time + randomBetween(TURN_MIN, TURN_MAX);
		bat.speed = randomBetween(SPEED_MIN, SPEED_MAX);
		bat.want = bat.dir + randomBetween(-WANDER, WANDER);
	}
	if (isOutside(bat, bounds)) bat.want = towardInside(bat, bounds);
	bat.dir += turnDelta(bat.want, bat.dir) * Math.min(1, TURN_RATE * dt);
	bat.v += (bat.speed - bat.v) * Math.min(1, SPEED_RATE * dt);
	bat.x += Math.cos(bat.dir) * bat.v * dt;
	bat.y += Math.sin(bat.dir) * bat.v * VERTICAL_SQUASH * dt;
	bat.x = clamp(bat.x, 0, bounds.width);
	bat.y = clamp(bat.y, 0, bounds.height);
	bat.phase += (isDiving(bat) ? DIVE_BEAT_RATE : FLY_BEAT_RATE) * dt;
}

/** How hard the wings beat now: softer in a dive. */
export function beatOf(bat: Bat): number {
	return isDiving(bat) ? DIVE_BEAT : FLY_BEAT;
}

/** The beat a bat has when it is released, not yet flying. */
export const RELEASE_BEAT = REST_BEAT;

/** Where a bat is drawn and how its wings are set this frame. */
export type Pose = {
	left: number;
	top: number;
	tilt: number;
	wingAngle: number;
	fold: number;
};

export function poseOf(bat: Bat, beat: number): Pose {
	const isUp = Math.cos(bat.phase) < 0;
	return {
		left: bat.x - bat.radius,
		top:
			bat.y -
			bat.radius * HALF -
			Math.sin(bat.phase) * bat.radius * BODY_BOB_SHARE * beat,
		tilt: (Math.cos(bat.dir) * bat.v) / TILT_DIVISOR,
		wingAngle: Math.sin(bat.phase) * WING_ANGLE * beat,
		fold: isUp ? 1 - WING_FOLD * Math.abs(Math.cos(bat.phase)) * beat : 1,
	};
}
