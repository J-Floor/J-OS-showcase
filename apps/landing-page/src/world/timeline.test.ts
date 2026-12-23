import { expect, it } from "vitest";

import { mapFirstTimeline, phasesOf, STAGE_SCREENS } from "./timeline.ts";

it("runs the story, then the space, then the world", () => {
	expect(phasesOf(0)).toEqual({ story: 0, space: 0, world: 0 });
	expect(phasesOf(1)).toEqual({ story: 1, space: 1, world: 1 });
	const early = phasesOf(0.1);
	expect(early.story).toBeGreaterThan(0);
	expect(early.world).toBe(0);
	const late = phasesOf(0.7);
	expect(late.space).toBe(1);
	expect(late.world).toBeGreaterThan(0);
});

it("is fourteen and a tenth screens long, as the track's height says", () => {
	expect(STAGE_SCREENS).toBeCloseTo(14.1);
});

it("starts the world as soon as the map is in when the words follow the track", () => {
	expect(phasesOf(1, mapFirstTimeline)).toEqual({
		story: 1,
		space: 1,
		world: 1,
	});
	const mapIn = 5.3 / mapFirstTimeline.screens;
	expect(phasesOf(mapIn, mapFirstTimeline).world).toBe(0);
	expect(phasesOf(mapIn + 0.05, mapFirstTimeline).world).toBeGreaterThan(0);
	expect(phasesOf(mapIn + 0.05).world).toBe(0);
});
