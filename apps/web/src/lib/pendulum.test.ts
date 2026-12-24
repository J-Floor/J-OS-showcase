import { describe, expect, it } from "vitest";

import {
	advancePendulum,
	isPendulumAtRest,
	type Pendulum,
} from "./pendulum.ts";

const SWING = { pull: 34, damping: 1.5 };

describe("advancePendulum", () => {
	it("swings back toward straight down from a push to one side", () => {
		const pendulum: Pendulum = { angle: 0.5, speed: 0 };
		advancePendulum(pendulum, 0.1, SWING);
		expect(pendulum.angle).toBeLessThan(0.5);
		expect(pendulum.speed).toBeLessThan(0);
	});

	it("pushes the other way from the other side", () => {
		const pendulum: Pendulum = { angle: -0.5, speed: 0 };
		advancePendulum(pendulum, 0.1, SWING);
		expect(pendulum.angle).toBeGreaterThan(-0.5);
		expect(pendulum.speed).toBeGreaterThan(0);
	});

	it("keeps still at straight down", () => {
		const pendulum: Pendulum = { angle: 0, speed: 0 };
		advancePendulum(pendulum, 1, SWING);
		expect(pendulum).toEqual({ angle: 0, speed: 0 });
	});

	it("gives the same motion however the time is split", () => {
		const whole: Pendulum = { angle: 0.3, speed: 0.2 };
		const halves: Pendulum = { angle: 0.3, speed: 0.2 };
		advancePendulum(whole, 1, SWING);
		advancePendulum(halves, 0.5, SWING);
		advancePendulum(halves, 0.5, SWING);
		expect(halves.angle).toBeCloseTo(whole.angle, 9);
		expect(halves.speed).toBeCloseTo(whole.speed, 9);
	});

	it("runs down to rest once it has been left alone", () => {
		const pendulum: Pendulum = { angle: 0.2, speed: 0 };
		advancePendulum(pendulum, 10, SWING);
		expect(isPendulumAtRest(pendulum)).toBe(true);
	});

	it("damps faster with more damping", () => {
		const light: Pendulum = { angle: 0.4, speed: 0 };
		const heavy: Pendulum = { angle: 0.4, speed: 0 };
		advancePendulum(light, 2, { pull: 34, damping: 0.5 });
		advancePendulum(heavy, 2, { pull: 34, damping: 4 });
		expect(Math.abs(heavy.angle)).toBeLessThan(Math.abs(light.angle));
	});
});

describe("isPendulumAtRest", () => {
	it.each<[string, Pendulum, boolean]>([
		["still at straight down", { angle: 0, speed: 0 }, true],
		["angle just under the limit", { angle: 0.0014, speed: 0.009 }, true],
		["negative angle under the limit", { angle: -0.0014, speed: 0 }, true],
		["angle at the limit", { angle: 0.0015, speed: 0 }, false],
		["speed at the limit", { angle: 0, speed: 0.01 }, false],
		["moving fast", { angle: 0, speed: -0.5 }, false],
	])("%s", (_name, pendulum, expected) => {
		expect(isPendulumAtRest(pendulum)).toBe(expected);
	});
});
