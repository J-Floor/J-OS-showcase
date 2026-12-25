import { describe, expect, it } from "vitest";

import { intensityOf, lookOf, type Reading } from "./look.ts";

const DAY: Omit<Reading, "code"> = {
	temperature: 18,
	windSpeed: 5,
	windGusts: 10,
	precipitation: 0,
	isDay: true,
};
const NIGHT: Omit<Reading, "code"> = { ...DAY, isDay: false };

function reading(code: number, change: Partial<Reading> = {}): Reading {
	return { ...DAY, code, ...change };
}

describe("lookOf: the Weather table, first match wins", () => {
	it.each([
		["thunderstorm, low code 95", reading(95), "thunderstorm"],
		["thunderstorm, code 99", reading(99), "thunderstorm"],
		["snow, code 71", reading(71), "snow"],
		["snow, code 86", reading(86), "snow"],
		["rain, code 51", reading(51), "rain"],
		["rain, code 67", reading(67), "rain"],
		["rain, shower code 80", reading(80), "rain"],
		["rain, shower code 82", reading(82), "rain"],
		["fog, code 45", reading(45), "fog"],
		["fog, code 48", reading(48), "fog"],
		[
			"heatwave, by day at 30 °C",
			reading(1, { temperature: 30 }),
			"heatwave",
		],
		["cloud, code 2", reading(2), "cloud"],
		["cloud, code 3", reading(3), "cloud"],
		["sun, code 0 by day", reading(0), "sun"],
		["sun, code 1 by day", reading(1), "sun"],
		["clear night, code 0 at night", reading(0, NIGHT), "night"],
		["clear night, code 1 at night", reading(1, NIGHT), "night"],
		["cloud at night is still cloud", reading(3, NIGHT), "cloud"],
		["unknown code gives no look", reading(4), undefined],
		["unknown code 100 gives no look", reading(100), undefined],
	])("%s", (_name, input, expected) => {
		expect(lookOf(input, undefined)).toBe(expected);
	});

	it("a storm in high wind is a storm", () => {
		expect(
			lookOf(reading(95, { windSpeed: 60, windGusts: 90 }), undefined)
		).toBe("thunderstorm");
	});

	it("rain in high wind is rain, snow in high wind is snow", () => {
		expect(
			lookOf(reading(61, { windSpeed: 40, windGusts: 60 }), undefined)
		).toBe("rain");
		expect(
			lookOf(reading(73, { windSpeed: 40, windGusts: 60 }), undefined)
		).toBe("snow");
	});

	it("fog in high wind is fog", () => {
		expect(
			lookOf(reading(45, { windSpeed: 40, windGusts: 60 }), undefined)
		).toBe("fog");
	});

	it("wind beats heat and cloud", () => {
		expect(
			lookOf(reading(2, { temperature: 35, windSpeed: 30 }), undefined)
		).toBe("wind");
	});

	it("heat beats cloud and sun by day, but not at night", () => {
		expect(lookOf(reading(2, { temperature: 30 }), undefined)).toBe(
			"heatwave"
		);
		expect(
			lookOf(reading(0, { temperature: 30, isDay: false }), undefined)
		).toBe("night");
	});
});

describe("lookOf: the wind's hysteresis", () => {
	const WIND = "wind" as const;

	it.each([
		["average 30 turns wind on", { windSpeed: 30 }, undefined, "wind"],
		[
			"average 29 does not turn wind on",
			{ windSpeed: 29 },
			undefined,
			"sun",
		],
		["gusts 50 turn wind on", { windGusts: 50 }, undefined, "wind"],
		["gusts 49 do not turn wind on", { windGusts: 49 }, undefined, "sun"],
		["average 25 keeps wind on", { windSpeed: 25 }, WIND, "wind"],
		[
			"average 24 with gusts under 40 turns wind off",
			{ windSpeed: 24 },
			WIND,
			"sun",
		],
		["gusts 40 keep wind on", { windGusts: 40 }, WIND, "wind"],
		[
			"gusts 39 with average under 25 turn wind off",
			{ windGusts: 39 },
			WIND,
			"sun",
		],
	] as const)("%s", (_name, change, previous, expected) => {
		expect(lookOf(reading(0, change), previous)).toBe(expected);
	});

	it("a wind that is not on yet at average 25 stays off", () => {
		expect(lookOf(reading(0, { windSpeed: 25 }), undefined)).toBe("sun");
	});
});

describe("intensityOf", () => {
	it.each([
		[0, 0.25],
		[0.1, 0.25],
		[2, 0.25],
		[2.1, 0.5],
		[4, 0.5],
		[6, 0.75],
		[8, 1],
		[30, 1],
	])("precipitation %s mm/h gives %s", (precipitation, expected) => {
		expect(intensityOf(reading(63, { precipitation }))).toBe(expected);
	});

	it("is 0 under a sky from which nothing falls", () => {
		expect(intensityOf(reading(3, { precipitation: 4 }))).toBe(0);
	});
});
