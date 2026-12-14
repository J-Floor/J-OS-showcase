import { afterEach, expect, it, vi } from "vitest";

import {
	BONFIRE_PERIOD_MS,
	christmasScenes,
	FIREPLACE_PERIOD_MS,
	LIGHTS_PERIOD_MS,
	SNOWY_PERIOD_MS,
} from "./christmas.ts";
import {
	callsOf,
	expectNoSeam,
	itMountsAndStops,
	stubCanvas,
} from "./fake-canvas.ts";

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

it("has the four layouts in order", () => {
	expect(christmasScenes.map((scene) => scene.name)).toEqual([
		"Fireplace",
		"Snowy night",
		"Fairy lights",
		"Bonfire",
	]);
});

itMountsAndStops(
	christmasScenes,
	[".tv-fire-wall", ".tv-snow-sky", ".tv-lights-bg", ".tv-bonfire-sky"],
	FIREPLACE_PERIOD_MS - 1
);

for (const scene of christmasScenes) {
	it(`${scene.name} paints its canvas and stops drawing after stop`, () => {
		const { frames, context } = stubCanvas();
		const parent = document.createElement("div");
		const handle = scene.mount(parent, { isVisible: () => true });
		expect(parent.querySelector("canvas")).not.toBeNull();
		frames.run(1000);
		const drawn = callsOf(context, "clearRect").length;
		expect(drawn).toBeGreaterThan(0);
		handle.stop();
		frames.run(20_000);
		expect(callsOf(context, "clearRect")).toHaveLength(drawn);
	});
}

function mounted(index: number): HTMLElement {
	stubCanvas();
	const parent = document.createElement("div");
	christmasScenes[index]?.mount(parent, { isVisible: () => true });
	return parent;
}

it("builds the element counts the CSS :nth-child rules expect", () => {
	expect(mounted(0).querySelectorAll(".tv-flames > .tv-flame")).toHaveLength(
		7
	);
	const lights = mounted(2);
	expect(lights.querySelectorAll(".tv-lights-string")).toHaveLength(2);
	expect(lights.querySelectorAll(".tv-swag")).toHaveLength(8);
	for (const swag of lights.querySelectorAll(".tv-swag")) {
		expect(swag.querySelectorAll(":scope > .tv-bulb")).toHaveLength(4);
	}
	const bonfire = mounted(3);
	expect(bonfire.querySelectorAll(".tv-flames > .tv-flame")).toHaveLength(7);
	expect(bonfire.querySelectorAll(".tv-aurora")).toHaveLength(3);
	expect(bonfire.querySelectorAll(".tv-log")).toHaveLength(2);
});

it("every scene paints the end of its loop like its start (no seam)", () => {
	for (const [scene, period] of [
		[christmasScenes[0], FIREPLACE_PERIOD_MS],
		[christmasScenes[1], SNOWY_PERIOD_MS],
		[christmasScenes[2], LIGHTS_PERIOD_MS],
		[christmasScenes[3], BONFIRE_PERIOD_MS],
	] as const) {
		if (!scene) throw new Error("scene missing");
		expectNoSeam(scene, period);
	}
});
