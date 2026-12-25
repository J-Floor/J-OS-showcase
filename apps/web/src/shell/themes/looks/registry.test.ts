// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";

import { WEATHER_LOOKS } from "../../../../convex/lib/weather/look.ts";
import type { WeatherLook } from "../../../../convex/lib/weather/look.ts";

import { EVENTS } from "./calendar.ts";
import { EVENT, WEATHER } from "./registry.ts";

/** The slots each weather fills, from the spec's Weather table and the mockup. */
const WEATHER_SLOTS: Record<WeatherLook, readonly string[]> = {
	sun: ["sky"],
	cloud: ["sky"],
	fog: ["sky"],
	rain: ["fall", "sky"],
	thunderstorm: ["fall", "sky"],
	snow: ["fall", "sky"],
	wind: ["fall", "scene", "sky"],
	heatwave: ["sky"],
	night: ["sky"],
};

/** The slots each event fills, from the spec's Events table and the mockup. */
const EVENT_SLOTS: Record<(typeof EVENTS)[number], readonly string[]> = {
	newYear: ["music", "scene", "trim"],
	christmas: ["fall", "music", "sounds", "trim", "wear"],
	fasnacht: ["music", "fall", "trim"],
	easter: ["scene", "trim"],
	anniversary: ["fall", "scene", "trim"],
	sechselaeuten: ["scene", "trim"],
	nationalDay: ["scene", "trim"],
	streetParade: ["music", "sky", "trim"],
	knabenschiessen: ["scene", "trim"],
	halloween: ["music", "scene", "trim"],
};

function sorted(keys: readonly string[]): string[] {
	return [...keys].sort();
}

describe("the registry", () => {
	it("has a look for every weather and every event, and no other", () => {
		expect(Object.keys(WEATHER).sort()).toEqual(sorted(WEATHER_LOOKS));
		expect(Object.keys(EVENT).sort()).toEqual(sorted(EVENTS));
	});

	it.each(WEATHER_LOOKS)(
		"loads the %s weather and fills exactly its slots",
		async (key) => {
			const loaded = await WEATHER[key].load();
			expect(Object.keys(loaded).sort()).toEqual(
				sorted(WEATHER_SLOTS[key])
			);
		}
	);

	it.each(EVENTS)(
		"loads the %s event and fills exactly its slots",
		async (key) => {
			const loaded = await EVENT[key].load();
			expect(Object.keys(loaded).sort()).toEqual(
				sorted(EVENT_SLOTS[key])
			);
		}
	);

	it("gives every weather and event an icon", () => {
		for (const key of WEATHER_LOOKS)
			expect(WEATHER[key].icon).toMatch(/^\w+$/);
		for (const key of EVENTS) expect(EVENT[key].icon).toMatch(/^\w+$/);
	});

	it("shows a tree for Christmas", () => {
		expect(EVENT.christmas.icon).toBe("park");
	});

	it("gives the status bar the base colour of Christmas in both themes", () => {
		expect(EVENT.christmas.statusBar).toEqual({
			light: "#cfe0e8",
			dark: "#0d2119",
		});
	});

	it("gives every weather and event a status bar colour", () => {
		for (const key of WEATHER_LOOKS) {
			expect(WEATHER[key].statusBar.light).toMatch(/^#/);
			expect(WEATHER[key].statusBar.dark).toMatch(/^#/);
		}
		for (const key of EVENTS) {
			expect(EVENT[key].statusBar.light).toMatch(/^#/);
			expect(EVENT[key].statusBar.dark).toMatch(/^#/);
		}
	});

	it("uses the dark Christmas colour only for the dark theme", () => {
		expect(EVENT.christmas.statusBar.light).not.toBe(
			EVENT.christmas.statusBar.dark
		);
	});
});
