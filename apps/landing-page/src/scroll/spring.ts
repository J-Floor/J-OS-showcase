export type Spring = { value: number; velocity: number };

/** Below this distance (and speed) from its target a spring counts as at rest. */
const REST = 0.0005;

/**
 * One step of a critically damped spring toward `target`: it settles smoothly
 * with no overshoot, and keeps its speed when the target moves. `response` is
 * how long (in seconds) it takes to arrive; it has no fixed duration. The
 * closed-form solution is exact for any step length.
 */
export function springStep(
	spring: Spring,
	target: number,
	seconds: number,
	response: number
): Spring {
	const omega = (2 * Math.PI) / response;
	const offset = spring.value - target;
	const carry = spring.velocity + omega * offset;
	const decay = Math.exp(-omega * seconds);
	return {
		value: target + (offset + carry * seconds) * decay,
		velocity: (spring.velocity - omega * carry * seconds) * decay,
	};
}

export function isAtRest(spring: Spring, target: number) {
	return (
		Math.abs(spring.value - target) < REST &&
		Math.abs(spring.velocity) < REST
	);
}
