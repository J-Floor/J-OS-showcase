import { expect, it } from "vitest";

import { isAtRest, springStep, type Spring } from "./spring.ts";

const RESPONSE = 0.3;

function run(from: Spring, target: number, steps: number, seconds: number) {
	let spring = from;
	const values: number[] = [];
	for (let step = 0; step < steps; step += 1) {
		spring = springStep(spring, target, seconds, RESPONSE);
		values.push(spring.value);
	}
	return { spring, values };
}

it("arrives at its target", () => {
	const { spring } = run({ value: 0, velocity: 0 }, 1, 120, 1 / 60);
	expect(isAtRest(spring, 1)).toBe(true);
});

it("never overshoots from rest, and only moves forward", () => {
	const { values } = run({ value: 0, velocity: 0 }, 1, 120, 1 / 60);
	for (const [position, value] of values.entries()) {
		expect(value).toBeLessThanOrEqual(1);
		if (position > 0)
			expect(value).toBeGreaterThanOrEqual(values[position - 1] ?? 0);
	}
});

it("takes the same path however the time is cut up", () => {
	const whole = springStep({ value: 0, velocity: 0 }, 1, 0.2, RESPONSE);
	const halves = run({ value: 0, velocity: 0 }, 1, 2, 0.1).spring;
	expect(halves.value).toBeCloseTo(whole.value, 10);
	expect(halves.velocity).toBeCloseTo(whole.velocity, 10);
});

it("keeps its speed when the target changes mid-flight", () => {
	const moving = run({ value: 0, velocity: 0 }, 1, 6, 1 / 60).spring;
	const next = springStep(moving, 0.5, 0, RESPONSE);
	expect(next.velocity).toBeCloseTo(moving.velocity, 10);
	expect(next.value).toBeCloseTo(moving.value, 10);
});

it("is not at rest while it still has speed", () => {
	expect(isAtRest({ value: 1, velocity: 0.5 }, 1)).toBe(false);
	expect(isAtRest({ value: 0.5, velocity: 0 }, 1)).toBe(false);
});
