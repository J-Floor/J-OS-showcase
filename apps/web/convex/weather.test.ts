import { convexTest, type TestConvex } from "convex-test";
import { okAsync, errAsync } from "neverthrow";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { someoneIn } from "../test-stubs/someoneIn.ts";

import { api, internal } from "./_generated/api";
import type { WeatherError } from "./lib/errors/weather.ts";
import type { Reading } from "./lib/weather/look.ts";
import { setWeatherProviderForTests } from "./lib/weather/provider.ts";
import schema from "./schema.ts";
import { recordReading } from "./weather.ts";

const modules = import.meta.glob("./**/*.*s");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
// 2026-12-25 10:00 Zurich (CET).
const T0 = Date.parse("2026-12-25T09:00:00Z");

type Backend = TestConvex<typeof schema>;

const SUNNY: Reading = {
	code: 0,
	temperature: 4,
	windSpeed: 3,
	windGusts: 9,
	precipitation: 0,
	isDay: true,
};
const RAINY: Reading = {
	code: 63,
	temperature: 6,
	windSpeed: 12,
	windGusts: 20,
	precipitation: 3.4,
	isDay: true,
};
const FAILURE: WeatherError = {
	type: "WeatherProviderFailed",
	detail: "request failed",
};

/** A provider whose next read is whatever the test set. */
let next: { reading: Reading } | { error: WeatherError } = { reading: SUNNY };

beforeEach(() => {
	setWeatherProviderForTests({
		read: () => {
			return "error" in next
				? errAsync(next.error)
				: okAsync(next.reading);
		},
	});
	setNow(T0);
});

afterEach(() => {
	setWeatherProviderForTests(undefined);
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function setNow(at: number) {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(at);
}

function weatherRow(backend: Backend) {
	return backend.run((context) => context.db.query("weather").first());
}

function checkRow(backend: Backend) {
	return backend.run((context) => context.db.query("weatherChecks").first());
}

function poll(backend: Backend) {
	return backend.action(internal.weather.poll, {});
}

describe("poll and current", () => {
	it("stores the first reading's look, intensity and wind, and its read time", async () => {
		const backend = convexTest(schema, modules);
		next = { reading: RAINY };
		await poll(backend);
		expect(await weatherRow(backend)).toMatchObject({
			look: "rain",
			intensity: 0.5,
			wind: 10,
		});
		const check = await checkRow(backend);
		expect(check?.readAt).toBe(T0);
	});

	it("current shows the stored look to a signed-in member, and nothing before a read", async () => {
		const backend = convexTest(schema, modules);
		const member = await someoneIn("member").signsInTo(backend);
		const before = await member.query(api.weather.current, {});
		expect(before).toBeNull();
		next = { reading: SUNNY };
		await poll(backend);
		const after = await member.query(api.weather.current, {});
		expect(after).toEqual({
			look: "sun",
			intensity: 0,
			wind: 0,
		});
	});

	it("refuses a signed-out caller", async () => {
		const backend = convexTest(schema, modules);
		await expect(backend.query(api.weather.current, {})).toBeRefusedAs(
			"NotAuthenticated"
		);
	});

	it("an unchanged reading writes no change to the weather row", async () => {
		const backend = convexTest(schema, modules);
		next = { reading: SUNNY };
		await poll(backend);
		const before = await weatherRow(backend);
		let patched: unknown[][] = [];
		await backend.run(async (context) => {
			const spy = vi.spyOn(context.db, "patch");
			await recordReading(context, SUNNY, T0 + 15 * MINUTE);
			patched = spy.mock.calls;
		});
		// The check row moves; the weather row is not patched.
		const weatherPatches = patched.filter(([id]) => id === before?._id);
		expect(weatherPatches).toEqual([]);
		const check = await checkRow(backend);
		expect(check?.readAt).toBe(T0 + 15 * MINUTE);
	});

	it("a changed reading patches the weather row", async () => {
		const backend = convexTest(schema, modules);
		next = { reading: SUNNY };
		await poll(backend);
		next = { reading: RAINY };
		setNow(T0 + 15 * MINUTE);
		await poll(backend);
		expect(await weatherRow(backend)).toMatchObject({ look: "rain" });
	});

	it("a failed read keeps the look and logs the failure", async () => {
		const backend = convexTest(schema, modules);
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		next = { reading: RAINY };
		await poll(backend);
		next = { error: FAILURE };
		setNow(T0 + HOUR);
		await poll(backend);
		const row = await weatherRow(backend);
		expect(row).toMatchObject({ look: "rain" });
		expect(warn).toHaveBeenCalledWith(
			expect.stringContaining("request failed")
		);
	});

	it("a failure within 2 hours of the last good reading keeps the look", async () => {
		const backend = convexTest(schema, modules);
		next = { reading: RAINY };
		await poll(backend);
		next = { error: FAILURE };
		setNow(T0 + 2 * HOUR);
		await poll(backend);
		expect(await weatherRow(backend)).toMatchObject({ look: "rain" });
	});

	it("a failure after 2 hours clears the look", async () => {
		const backend = convexTest(schema, modules);
		vi.spyOn(console, "warn").mockImplementation(() => {});
		next = { reading: RAINY };
		await poll(backend);
		next = { error: FAILURE };
		setNow(T0 + 2 * HOUR + 1);
		await poll(backend);
		expect(await weatherRow(backend)).toMatchObject({
			intensity: 0.5,
			wind: 10,
		});
		const row = await weatherRow(backend);
		expect(row?.look).toBeUndefined();
	});

	it("reads Open-Meteo", async () => {
		const backend = convexTest(schema, modules);
		setWeatherProviderForTests(undefined);
		const fetchStub = vi.fn<typeof fetch>(() =>
			Promise.resolve(
				new Response(
					JSON.stringify({
						current: {
							weather_code: 0,
							temperature_2m: 4,
							wind_speed_10m: 3,
							wind_gusts_10m: 9,
							precipitation: 0,
							interval: 900,
							is_day: 1,
						},
					}),
					{ status: 200 }
				)
			)
		);
		vi.stubGlobal("fetch", fetchStub);
		await poll(backend);
		expect(fetchStub).toHaveBeenCalledTimes(1);
		expect(fetchStub.mock.calls[0][0]).toContain(
			"https://api.open-meteo.com/v1/forecast?"
		);
		expect(await weatherRow(backend)).toMatchObject({ look: "sun" });
	});
});
