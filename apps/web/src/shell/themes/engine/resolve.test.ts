import { describe, expect, it } from "vitest";

import type { Look } from "./look.ts";
import { resolveLook } from "./resolve.ts";

function lookOf(name: string): Required<Look> {
	return {
		sky: () => name,
		fall: { lands: "splash", colour: { light: name, dark: name } },
		trim: { hanging: () => name, tones: [name] },
		scene: () => name,
		sounds: { doorOpened: () => {} },
		music: `${name}.mp3`,
		wear: () => () => {},
	};
}

const WEATHER = lookOf("weather");
const EVENT = lookOf("event");
const SLOTS = Object.keys(EVENT) as (keyof Look)[];

describe("resolveLook", () => {
	it.each(SLOTS)("takes %s from the event when it fills it", (slot) => {
		const look = resolveLook(WEATHER, { [slot]: EVENT[slot] });
		expect(look[slot]).toBe(EVENT[slot]);
		for (const other of SLOTS)
			if (other !== slot) expect(look[other]).toBe(WEATHER[other]);
	});

	it("shows the event alone without weather, and nothing without both", () => {
		expect(resolveLook(undefined, EVENT)).toEqual(EVENT);
		expect(
			Object.values(resolveLook(undefined, undefined)).filter(Boolean)
		).toEqual([]);
	});
});
