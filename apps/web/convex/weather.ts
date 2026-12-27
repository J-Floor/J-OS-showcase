import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalAction, type MutationCtx } from "./_generated/server";
import { weatherErrorDetail } from "./lib/errors/weather.ts";
import { can, internalMutation } from "./lib/functions.ts";
import type { JobResult } from "./lib/jobRun.ts";
import {
	intensityOf,
	lookOf,
	type Reading,
	type WeatherLook,
} from "./lib/weather/look.ts";
import { openMeteoProvider } from "./lib/weather/openMeteo.ts";
import {
	injectedWeatherProvider,
	type WeatherProvider,
} from "./lib/weather/provider.ts";

/** A failed read keeps the last look this long; past it, there is no look. */
const HOUR_MS = 3_600_000;
const STALE_AFTER_MS = 2 * HOUR_MS;
const WIND_STEP_KMH = 10;

export type WeatherAnswer = {
	look: WeatherLook;
	intensity: number;
	wind: number;
} | null;

const readingValidator = v.object({
	code: v.number(),
	temperature: v.number(),
	windSpeed: v.number(),
	windGusts: v.number(),
	precipitation: v.number(),
	isDay: v.boolean(),
});

function weatherProvider(): WeatherProvider {
	return injectedWeatherProvider() ?? openMeteoProvider(fetch);
}

function windOf(reading: Reading): number {
	return Math.round(reading.windSpeed / WIND_STEP_KMH) * WIND_STEP_KMH;
}

/** A failed read: the look clears once the last good reading is too old. */
async function clearStaleLook(
	context: MutationCtx,
	row: Doc<"weather"> | null,
	check: Doc<"weatherChecks"> | null,
	at: number
): Promise<void> {
	const isStale = check !== null && at - check.readAt > STALE_AFTER_MS;
	if (row?.look !== undefined && isStale)
		await context.db.patch(row._id, { look: undefined });
}

/** Moves the last-good-read time on; the row is written every good read. */
async function writeCheck(
	context: MutationCtx,
	check: Doc<"weatherChecks"> | null,
	at: number
): Promise<void> {
	await (check
		? context.db.patch(check._id, { readAt: at })
		: context.db.insert("weatherChecks", { readAt: at }));
}

/** Writes the weather row only when its look, intensity or wind changed. */
async function writeWeather(
	context: MutationCtx,
	row: Doc<"weather"> | null,
	next: { look: WeatherLook | undefined; intensity: number; wind: number }
): Promise<void> {
	if (!row) {
		await context.db.insert("weather", {
			...(next.look !== undefined && { look: next.look }),
			intensity: next.intensity,
			wind: next.wind,
		});
		return;
	}
	const isUnchanged =
		row.look === next.look &&
		row.intensity === next.intensity &&
		row.wind === next.wind;
	if (!isUnchanged) await context.db.patch(row._id, next);
}

/** The poll's write. A good reading moves the check time and, when it changes
 *  the row, the weather; a failed read (no reading) only clears a stale look. */
export async function recordReading(
	context: MutationCtx,
	reading: Reading | undefined,
	at: number
): Promise<void> {
	const row = await context.db.query("weather").first();
	const check = await context.db.query("weatherChecks").first();
	if (reading === undefined) {
		await clearStaleLook(context, row, check, at);
		return;
	}
	await writeCheck(context, check, at);
	await writeWeather(context, row, {
		look: lookOf(reading, row?.look),
		intensity: intensityOf(reading),
		wind: windOf(reading),
	});
}

/** Every 15 minutes: one read of the weather, then one write. A failed read is
 *  logged and still recorded, so a stale look clears on time. */
export const poll = internalAction({
	args: {},
	handler: async (context): Promise<JobResult> => {
		const result = await weatherProvider().read();
		if (result.isErr()) {
			// oxlint-disable-next-line eslint/no-console -- the operator reads a failed weather read in the Convex logs
			console.warn(`[weather-poll] ${weatherErrorDetail(result.error)}`);
		}
		await context.runMutation(internal.weather.record, {
			...(result.isOk() ? { reading: result.value } : {}),
			at: Date.now(),
		});
		return result.isOk() ? {} : { failed: "unreachable" };
	},
});

/** The poll's write: see `recordReading`. */
export const record = internalMutation({
	args: { reading: v.optional(readingValidator), at: v.number() },
	handler: async (context, { reading, at }): Promise<null> => {
		await recordReading(context, reading, at);
		return null;
	},
});

/** The weather at the centre of Zurich for the Zurich theme, or null when there
 *  is no look (none read yet, or the last good reading is too old). */
export const current = can("view")
	.the("SpaceInfo")
	.asQuery({
		args: {},
		handler: async (context): Promise<WeatherAnswer> => {
			const row = await context.db.query("weather").first();
			if (row?.look === undefined) return null;
			return { look: row.look, intensity: row.intensity, wind: row.wind };
		},
	});
