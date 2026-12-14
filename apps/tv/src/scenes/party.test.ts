import { afterEach, expect, it, vi } from "vitest";

import {
	callsOf,
	expectNoSeam,
	itMountsAndStops,
	stubCanvas,
} from "./fake-canvas.ts";
import { partyScenes, WAVES_PERIOD_MS } from "./party.ts";

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

it("has the four layouts in order", () => {
	expect(partyScenes.map((scene) => scene.name)).toEqual([
		"Lasers",
		"Sound waves",
		"Disco ball",
		"Flow",
	]);
});

itMountsAndStops(
	partyScenes,
	[".tv-lasers", ".tv-wave-bg", ".tv-disco-ball", ".tv-blobs"],
	WAVES_PERIOD_MS - 1
);

it("the sound waves draw five waves and close their loop without a seam", () => {
	const waves = partyScenes[1];
	if (!waves) throw new Error("scene missing");
	const { frames, context } = stubCanvas();
	const handle = waves.mount(document.createElement("div"), {
		isVisible: () => true,
	});
	frames.run(1000);
	expect(callsOf(context, "stroke")).toHaveLength(5);
	handle.stop();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	expectNoSeam(waves, WAVES_PERIOD_MS);
});

it("the lasers, disco ball and flow need no canvas", () => {
	for (const index of [0, 2, 3]) {
		const parent = document.createElement("div");
		partyScenes[index]?.mount(parent, { isVisible: () => true });
		expect(parent.querySelector("canvas")).toBeNull();
	}
});
