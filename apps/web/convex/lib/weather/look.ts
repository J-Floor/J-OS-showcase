// The weather table: a reading from the provider in, the look the Zurich
// theme wears out. Pure; the backend decides, the app only shows.
import { v } from "convex/values";

export const WEATHER_LOOKS = [
	"sun",
	"cloud",
	"fog",
	"rain",
	"thunderstorm",
	"snow",
	"wind",
	"heatwave",
	"night",
] as const;

export const weatherLookValidator = v.union(
	...WEATHER_LOOKS.map((look) => v.literal(look))
);

export type WeatherLook = (typeof WEATHER_LOOKS)[number];

/** One current reading: WMO weather code, °C, km/h, mm an hour. */
export type Reading = {
	code: number;
	temperature: number;
	windSpeed: number;
	windGusts: number;
	precipitation: number;
	isDay: boolean;
};

type CodeRange = { readonly first: number; readonly last: number };

const THUNDERSTORM: CodeRange[] = [{ first: 95, last: 99 }];
const SNOW: CodeRange[] = [
	{ first: 71, last: 77 },
	{ first: 85, last: 86 },
];
const RAIN: CodeRange[] = [
	{ first: 51, last: 67 },
	{ first: 80, last: 82 },
];
const FALLING = [THUNDERSTORM, SNOW, RAIN];
const FOG: CodeRange[] = [
	{ first: 45, last: 45 },
	{ first: 48, last: 48 },
];
const CLOUD: CodeRange[] = [{ first: 2, last: 3 }];
const CLEAR: CodeRange[] = [{ first: 0, last: 1 }];
const KNOWN: CodeRange[] = [
	...CLEAR,
	...CLOUD,
	...FOG,
	...RAIN,
	...SNOW,
	...THUNDERSTORM,
];

const WIND_ON_SPEED = 30;
const WIND_ON_GUSTS = 50;
const WIND_OFF_SPEED = 25;
const WIND_OFF_GUSTS = 40;
const HEATWAVE_TEMPERATURE = 30;
/** Each step of precipitation, in mm an hour, adds one quarter of intensity. */
const MM_PER_INTENSITY_STEP = 2;
const INTENSITY_STEP = 0.25;
const MAX_INTENSITY_STEPS = 4;

function inRanges(code: number, ranges: readonly CodeRange[]): boolean {
	return ranges.some(({ first, last }) => code >= first && code <= last);
}

/** Once on, wind stays on until the average is under 25 km/h and the gusts
 *  are under 40 km/h. */
function isWindy(reading: Reading, previous: WeatherLook | undefined): boolean {
	if (
		reading.windSpeed >= WIND_ON_SPEED ||
		reading.windGusts >= WIND_ON_GUSTS
	)
		return true;
	if (previous !== "wind") return false;
	return (
		reading.windSpeed >= WIND_OFF_SPEED ||
		reading.windGusts >= WIND_OFF_GUSTS
	);
}

/** The rows above wind: precipitation and fog, which win in any wind. */
function weatherOfCode(code: number): WeatherLook | undefined {
	if (inRanges(code, THUNDERSTORM)) return "thunderstorm";
	if (inRanges(code, SNOW)) return "snow";
	if (inRanges(code, RAIN)) return "rain";
	if (inRanges(code, FOG)) return "fog";
	return undefined;
}

/** The look for a reading, or undefined for a code the table does not know.
 *  `previous` is the look already shown, which the wind's hysteresis needs. */
export function lookOf(
	reading: Reading,
	previous: WeatherLook | undefined
): WeatherLook | undefined {
	const { code } = reading;
	if (!inRanges(code, KNOWN)) return undefined;
	const weather = weatherOfCode(code);
	if (weather !== undefined) return weather;
	if (isWindy(reading, previous)) return "wind";
	if (reading.isDay && reading.temperature >= HEATWAVE_TEMPERATURE)
		return "heatwave";
	if (inRanges(code, CLOUD)) return "cloud";
	return reading.isDay ? "sun" : "night";
}

/** How much falls: a quarter per 2 mm an hour, to 1 at 8 mm. A drizzle that
 *  measures 0 mm still falls. */
export function intensityOf(reading: Reading): number {
	if (!FALLING.some((ranges) => inRanges(reading.code, ranges))) return 0;
	const steps = Math.ceil(reading.precipitation / MM_PER_INTENSITY_STEP);
	return Math.min(MAX_INTENSITY_STEPS, Math.max(1, steps)) * INTENSITY_STEP;
}
