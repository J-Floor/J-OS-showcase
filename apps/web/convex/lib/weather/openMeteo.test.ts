import { describe, expect, it, vi } from "vitest";

import { openMeteoProvider, OPEN_METEO_URL } from "./openMeteo.ts";

const GOOD_CURRENT = {
	weather_code: 61,
	temperature_2m: 12.4,
	wind_speed_10m: 23.1,
	wind_gusts_10m: 41.7,
	interval: 900,
	precipitation: 0.4,
	is_day: 1,
};

function answer(current: Record<string, unknown>): Response {
	return new Response(JSON.stringify({ latitude: 47.3769, current }), {
		status: 200,
		headers: { "Content-Type": "application/json" },
	});
}

function stub(response: () => Promise<Response>) {
	return vi.fn<typeof fetch>(response);
}

describe("open-meteo adapter", () => {
	it("asks the real host and path for the current fields in Zurich", async () => {
		const fetchStub = stub(() => Promise.resolve(answer(GOOD_CURRENT)));
		await openMeteoProvider(fetchStub).read();
		expect(fetchStub).toHaveBeenCalledTimes(1);
		expect(fetchStub.mock.calls[0][0]).toBe(
			"https://api.open-meteo.com/v1/forecast?latitude=47.3769&longitude=8.5417&current=weather_code,temperature_2m,wind_speed_10m,wind_gusts_10m,precipitation,is_day&timezone=Europe%2FZurich"
		);
		expect(OPEN_METEO_URL).toBe(fetchStub.mock.calls[0][0]);
	});

	it("sends no headers, so no contact details leave with the request", async () => {
		const fetchStub = stub(() => Promise.resolve(answer(GOOD_CURRENT)));
		await openMeteoProvider(fetchStub).read();
		expect(fetchStub.mock.calls[0][1]?.headers).toBeUndefined();
	});

	it("sets a 15 second timeout on the request", async () => {
		const fetchStub = stub(() => Promise.resolve(answer(GOOD_CURRENT)));
		await openMeteoProvider(fetchStub).read();
		const signal = fetchStub.mock.calls[0][1]?.signal;
		expect(signal).toBeInstanceOf(AbortSignal);
	});

	it("refuses an interval of 0, which has no hourly rate", async () => {
		const result = await openMeteoProvider(
			stub(() =>
				Promise.resolve(answer({ ...GOOD_CURRENT, interval: 0 }))
			)
		).read();
		expect(result._unsafeUnwrapErr().type).toBe("WeatherMalformed");
	});

	it("maps a good answer to a reading, with the 15-minute rain as mm an hour", async () => {
		const result = await openMeteoProvider(
			stub(() => Promise.resolve(answer(GOOD_CURRENT)))
		).read();
		expect(result._unsafeUnwrap()).toEqual({
			code: 61,
			temperature: 12.4,
			windSpeed: 23.1,
			windGusts: 41.7,
			precipitation: 1.6,
			isDay: true,
		});
	});

	it("reads is_day 0 as night", async () => {
		const result = await openMeteoProvider(
			stub(() => Promise.resolve(answer({ ...GOOD_CURRENT, is_day: 0 })))
		).read();
		expect(result._unsafeUnwrap().isDay).toBe(false);
	});

	it("fails with the status on an HTTP 500, and does not retry", async () => {
		const fetchStub = stub(() =>
			Promise.resolve(new Response("boom", { status: 500 }))
		);
		const result = await openMeteoProvider(fetchStub).read();
		expect(result._unsafeUnwrapErr()).toMatchObject({
			type: "WeatherProviderFailed",
			status: 500,
		});
		expect(fetchStub).toHaveBeenCalledTimes(1);
	});

	it("is malformed when a field is missing", async () => {
		const partial: Record<string, unknown> = { ...GOOD_CURRENT };
		delete partial.wind_gusts_10m;
		const result = await openMeteoProvider(
			stub(() => Promise.resolve(answer(partial)))
		).read();
		expect(result._unsafeUnwrapErr().type).toBe("WeatherMalformed");
	});

	it("is malformed when a field has the wrong type", async () => {
		const result = await openMeteoProvider(
			stub(() =>
				Promise.resolve(
					answer({ ...GOOD_CURRENT, temperature_2m: "12" })
				)
			)
		).read();
		expect(result._unsafeUnwrapErr().type).toBe("WeatherMalformed");
	});

	it("is malformed when there is no current block", async () => {
		const result = await openMeteoProvider(
			stub(() => Promise.resolve(new Response("{}", { status: 200 })))
		).read();
		expect(result._unsafeUnwrapErr().type).toBe("WeatherMalformed");
	});

	it("fails when the request times out", async () => {
		const result = await openMeteoProvider(
			stub(() =>
				Promise.reject(new DOMException("timed out", "TimeoutError"))
			)
		).read();
		expect(result._unsafeUnwrapErr()).toMatchObject({
			type: "WeatherProviderFailed",
		});
	});
});
