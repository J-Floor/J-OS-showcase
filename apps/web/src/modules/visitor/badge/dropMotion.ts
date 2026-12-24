// The badge's arrival: a small simulation, not a keyframe animation. Copied
// from the approved canvas (arrival-motion.js); the numbers are the owner's.

/** Where the badge starts, above its resting place, in px. */
const START_Y = -640;
/** Gravity, px per s². */
const GRAVITY = 6200;
/** The strap's pull back to straight, and the damping on the way. */
const STRAP_STIFFNESS = 2600;
const STRAP_DAMPING = 14;
/** The strap catches the badge once it is below the resting line. */
const CATCH_SPEED_KEPT = 0.34;
const CATCH_SWING_KICK = 0.62;
/** Snap to rest when this close to the line and this slow. */
const SNAP_DISTANCE = 0.6;
const SNAP_SPEED = 90;
/** The rocking: a pendulum pull and its damping (calm damps harder). */
const SWING_PULL = 34;
const SWING_DAMPING = 1.5;
const SWING_DAMPING_CALM = 9;
/** Rest: the tilt and its speed are below these. */
const REST_ANGLE = 0.0015;
const REST_SPEED = 0.01;
/** The fixed integration step, in s, and the most a frame may advance. */
const STEP_SECONDS = 0.002;
export const MAX_FRAME_SECONDS = 0.05;

/** The strap's loose hang: its bow out at the sides, and the bottom at rest. */
const STRAP_TOP_Y = -150;
const STRAP_BOTTOM_X = 60;
const STRAP_BOTTOM_REST_Y = 90;
const STRAP_SIDE_X = 65;
const STRAP_MAX_BOW = 120;
const STRAP_BOW_PER_SQRT = 9;
const STRAP_SAG = 0.75;

export type DropMotion = {
	/** Height above rest (negative is above), px. */
	y: number;
	/** Fall speed, px/s. */
	v: number;
	/** Tilt, rad. */
	a: number;
	/** Tilt speed, rad/s. */
	w: number;
	/** Whether the strap has caught the badge. */
	caught: boolean;
	/** Whether a field has focus: the swing damps at once. */
	calm: boolean;
};

/** The arrival before its first frame: above rest, a slight tilt. */
export function restingAbove(): DropMotion {
	return { y: START_Y, v: 0, a: 0.085, w: 0, caught: false, calm: false };
}

/** Advance the motion by `seconds` in fixed steps, stopping at rest. Mutates
 *  `motion`. Pure of the DOM. */
export function advanceMotion(motion: DropMotion, seconds: number): void {
	let left = seconds;
	while (left > 0 && !isAtRest(motion)) {
		advance(motion, Math.min(left, STEP_SECONDS));
		left -= STEP_SECONDS;
	}
}

function advance(motion: DropMotion, dt: number): void {
	let force = GRAVITY;
	if (motion.y > 0) {
		if (!motion.caught) {
			motion.caught = true;
			motion.v *= CATCH_SPEED_KEPT;
			motion.w -= CATCH_SWING_KICK;
		}
		force = -STRAP_STIFFNESS * motion.y - STRAP_DAMPING * motion.v;
	}
	motion.v += force * dt;
	motion.y += motion.v * dt;
	if (
		motion.caught &&
		Math.abs(motion.y) < SNAP_DISTANCE &&
		Math.abs(motion.v) < SNAP_SPEED
	) {
		motion.y = 0;
		motion.v = 0;
	}
	if (motion.caught) {
		const damping = motion.calm ? SWING_DAMPING_CALM : SWING_DAMPING;
		motion.w +=
			(-SWING_PULL * Math.sin(motion.a) - damping * motion.w) * dt;
		motion.a += motion.w * dt;
	}
	if (!isAtRest(motion)) {
		return;
	}
	motion.a = 0;
	motion.y = 0;
}

/** At rest: caught, on the line, and hardly tilting. */
export function isAtRest(motion: DropMotion): boolean {
	return (
		motion.caught &&
		motion.y === 0 &&
		Math.abs(motion.a) < REST_ANGLE &&
		Math.abs(motion.w) < REST_SPEED
	);
}

/** The strap as an SVG path: side -1 is the back band, 1 the front band.
 *  Straight at y = 0; it bows out and sags as the badge drops below it. */
export function strapPath(side: -1 | 1, y: number): string {
	const startX = STRAP_BOTTOM_X + side * STRAP_SIDE_X;
	const bottomY = STRAP_BOTTOM_REST_Y + y;
	const slack = Math.max(0, -y);
	const bow = Math.min(STRAP_MAX_BOW, STRAP_BOW_PER_SQRT * Math.sqrt(slack));
	const controlX = (startX + STRAP_BOTTOM_X) / 2 + side * bow;
	const controlY = (STRAP_TOP_Y + bottomY) / 2 + slack * STRAP_SAG;
	return `M${startX} ${STRAP_TOP_Y}Q${controlX.toFixed(1)} ${controlY.toFixed(1)} ${STRAP_BOTTOM_X} ${bottomY.toFixed(1)}`;
}
