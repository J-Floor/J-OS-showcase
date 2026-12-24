/** A pendulum: its angle in radians from hanging straight down, and its
 *  angular speed in radians per second. */
export type Pendulum = { angle: number; speed: number };

type PendulumOptions = {
	/** How hard gravity pulls it back to straight down. */
	pull: number;
	/** How quickly its speed bleeds away. */
	damping: number;
};

const STEP_SECONDS = 0.002;
const REST_ANGLE = 0.0015;
const REST_SPEED = 0.01;

/** Moves the pendulum on by `seconds`, in fixed steps: the same motion however
 *  the time is split between calls. */
export function advancePendulum(
	pendulum: Pendulum,
	seconds: number,
	options: PendulumOptions
): void {
	let remaining = seconds;
	while (remaining > 0) {
		const step = Math.min(STEP_SECONDS, remaining);
		pendulum.speed +=
			(-options.pull * Math.sin(pendulum.angle) -
				options.damping * pendulum.speed) *
			step;
		pendulum.angle += pendulum.speed * step;
		remaining -= step;
	}
}

/** Whether the pendulum has stopped for good, to the eye. */
export function isPendulumAtRest(pendulum: Pendulum): boolean {
	return (
		Math.abs(pendulum.angle) < REST_ANGLE &&
		Math.abs(pendulum.speed) < REST_SPEED
	);
}
