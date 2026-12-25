// @vitest-environment happy-dom
import { render } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";

import { fakeStage, type FakeStage } from "../../engine/testStage.ts";

import { NationalDayFireworks, NewYearFireworks } from "./Fireworks.tsx";

const RED = "#e8252c";
const WHITE = "#fff";
const GOLD = "#b98700";
const SPARKS_DARK = ["#ff5a4d", "#ffd23f", "#4fb0ff", "#7be07b", "#ff7ad1"];
const SPARKS_LIGHT = ["#cf1f2e", "#c46f00", "#1561c4", "#16803f", "#b01a80"];
const FRAME = 1 / 20;
const TRAIL_GRAVITY = 70;

/** The sparks of bursts: the ones with a trail. */
function bursts(fake: FakeStage) {
	return fake.sparks.filter((spark) => spark.hasTrail === true);
}

function run(fake: FakeStage, seconds: number): void {
	for (let elapsed = 0; elapsed < seconds; elapsed += FRAME)
		fake.frame(FRAME);
}

describe("1 August fireworks", () => {
	it("burst red and white in the dark theme", () => {
		const fake = fakeStage({ theme: "dark" });
		render(() => <NationalDayFireworks stage={fake.stage} />);

		run(fake, 6);

		const colours = new Set(bursts(fake).map((spark) => spark.colour));
		expect(colours.has(RED)).toBe(true);
		expect(colours.has(WHITE)).toBe(true);
		expect(
			[...colours].every((colour) => colour === RED || colour === WHITE)
		).toBe(true);
	});

	it("burst red and gold in the light theme", () => {
		const fake = fakeStage({ theme: "light" });
		render(() => <NationalDayFireworks stage={fake.stage} />);

		run(fake, 6);

		const colours = new Set(bursts(fake).map((spark) => spark.colour));
		expect(colours.has(GOLD)).toBe(true);
		expect(colours.has(WHITE)).toBe(false);
		expect(
			[...colours].every((colour) => colour === RED || colour === GOLD)
		).toBe(true);
	});

	it("gives each burst a trail and gravity", () => {
		const fake = fakeStage({ theme: "dark" });
		render(() => <NationalDayFireworks stage={fake.stage} />);

		run(fake, 6);

		const burst = bursts(fake);
		expect(burst.length).toBeGreaterThan(0);
		expect(burst.every((spark) => spark.gravity === TRAIL_GRAVITY)).toBe(
			true
		);
	});
});

describe("New Year fireworks", () => {
	it("burst every colour of the dark scheme", () => {
		const fake = fakeStage({ theme: "dark" });
		render(() => <NewYearFireworks stage={fake.stage} />);

		run(fake, 30);

		const colours = new Set(bursts(fake).map((spark) => spark.colour));
		for (const colour of SPARKS_DARK)
			expect(colours.has(colour)).toBe(true);
	});

	it("burst the deeper colours in the light theme", () => {
		const fake = fakeStage({ theme: "light" });
		render(() => <NewYearFireworks stage={fake.stage} />);

		run(fake, 30);

		const colours = bursts(fake).map((spark) => spark.colour);
		expect(colours.every((colour) => SPARKS_LIGHT.includes(colour))).toBe(
			true
		);
		expect(colours.some((colour) => SPARKS_DARK.includes(colour))).toBe(
			false
		);
	});
});

describe("the fireworks' still picture", () => {
	it("draws one set of rings and subscribes to no frame", () => {
		const fake = fakeStage({ theme: "dark", isStill: true });
		render(() => <NewYearFireworks stage={fake.stage} />);

		expect(fake.subscriptions()).toBe(0);
		expect(fake.sparks).toHaveLength(3 * 20);
		expect(fake.sparks.every((spark) => spark.velocityX === 0)).toBe(true);
	});

	it("draws the August rings in red", () => {
		const fake = fakeStage({ theme: "light", isStill: true });
		render(() => <NationalDayFireworks stage={fake.stage} />);

		expect(fake.sparks.every((spark) => spark.colour === RED)).toBe(true);
	});

	it("takes its still picture with it when it goes", () => {
		const fake = fakeStage({ isStill: true });
		const { unmount } = render(() => (
			<NewYearFireworks stage={fake.stage} />
		));
		expect(fake.sparks.length).toBeGreaterThan(0);
		unmount();
		expect(fake.sparks).toHaveLength(0);
	});
});
