// The Open-Meteo adapter: the only file that knows the vendor. One GET for
// the current weather at the centre of Zurich. No key, and no contact details
// are sent. Open-Meteo's data is CC BY 4.0; the Space page credits it.
import { err, ok, type Result, ResultAsync } from "neverthrow";

import type { WeatherError } from "../errors/weather.ts";

import type { Reading } from "./look.ts";
import type { WeatherProvider } from "./provider.ts";

export const OPEN_METEO_URL =
	"https://api.open-meteo.com/v1/forecast?latitude=47.3769&longitude=8.5417&current=weather_code,temperature_2m,wind_speed_10m,wind_gusts_10m,precipitation,is_day&timezone=Europe%2FZurich";
const FETCH_TIMEOUT_MS = 15_000;
const SECONDS_PER_HOUR = 3600;
const NIGHT = 0;
const DAY = 1;

/** Open-Meteo's name for each number read. `interval` is the seconds that
 *  `precipitation` was summed over. */
const NUMBER_FIELDS = {
	code: "weather_code",
	temperature: "temperature_2m",
	windSpeed: "wind_speed_10m",
	windGusts: "wind_gusts_10m",
	precipitation: "precipitation",
	interval: "interval",
} as const;

function malformed(detail: string): WeatherError {
	return { type: "WeatherMalformed", detail };
}

/** One number field of the `current` block, or the malformed error for it. */
function numberOf(
	fields: Record<string, unknown>,
	name: string
): Result<number, WeatherError> {
	const value = fields[name];
	return typeof value === "number"
		? ok(value)
		: err(malformed(`${name} is not a number`));
}

/** The six numbers of the `current` block, or the first one that is not a
 *  number. */
type Numbers = {
	code: number;
	temperature: number;
	windSpeed: number;
	windGusts: number;
	precipitation: number;
	interval: number;
};

function numbersOf(
	fields: Record<string, unknown>
): Result<Numbers, WeatherError> {
	const code = numberOf(fields, NUMBER_FIELDS.code);
	if (code.isErr()) return err(code.error);
	const temperature = numberOf(fields, NUMBER_FIELDS.temperature);
	if (temperature.isErr()) return err(temperature.error);
	const windSpeed = numberOf(fields, NUMBER_FIELDS.windSpeed);
	if (windSpeed.isErr()) return err(windSpeed.error);
	const windGusts = numberOf(fields, NUMBER_FIELDS.windGusts);
	if (windGusts.isErr()) return err(windGusts.error);
	const precipitation = numberOf(fields, NUMBER_FIELDS.precipitation);
	if (precipitation.isErr()) return err(precipitation.error);
	const interval = numberOf(fields, NUMBER_FIELDS.interval);
	if (interval.isErr()) return err(interval.error);
	return ok({
		code: code.value,
		temperature: temperature.value,
		windSpeed: windSpeed.value,
		windGusts: windGusts.value,
		precipitation: precipitation.value,
		interval: interval.value,
	});
}

/** The `current` block read field by field; any field missing or of the
 *  wrong type makes the whole answer malformed. */
function readingOf(body: unknown): Result<Reading, WeatherError> {
	const current = (body as { current?: unknown } | null)?.current;
	if (typeof current !== "object" || current === null)
		return err(malformed("no current block"));
	const fields = current as Record<string, unknown>;
	const numbers = numbersOf(fields);
	if (numbers.isErr()) return err(numbers.error);
	const { interval } = numbers.value;
	if (interval === 0) return err(malformed("interval is 0"));
	if (fields.is_day !== DAY && fields.is_day !== NIGHT)
		return err(malformed("is_day is not 0 or 1"));
	return ok({
		code: numbers.value.code,
		temperature: numbers.value.temperature,
		windSpeed: numbers.value.windSpeed,
		windGusts: numbers.value.windGusts,
		precipitation:
			numbers.value.precipitation * (SECONDS_PER_HOUR / interval),
		isDay: fields.is_day === DAY,
	});
}

async function readCurrent(
	fetchImpl: typeof fetch
): Promise<Result<Reading, WeatherError>> {
	const sent = await ResultAsync.fromPromise(
		fetchImpl(OPEN_METEO_URL, {
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
		}),
		(error): WeatherError => ({
			type: "WeatherProviderFailed",
			detail: `request failed: ${String(error)}`,
		})
	);
	if (sent.isErr()) return err(sent.error);
	if (!sent.value.ok)
		return err({
			type: "WeatherProviderFailed",
			detail: `HTTP ${sent.value.status}`,
			status: sent.value.status,
		});
	const body = await ResultAsync.fromPromise(
		sent.value.json() as Promise<unknown>,
		(error): WeatherError => malformed(`not JSON: ${String(error)}`)
	);
	return body.isErr() ? err(body.error) : readingOf(body.value);
}

/** The Open-Meteo provider, reading through `fetchImpl`. Tests pass a stub. */
export function openMeteoProvider(fetchImpl: typeof fetch): WeatherProvider {
	return { read: () => new ResultAsync(readCurrent(fetchImpl)) };
}
