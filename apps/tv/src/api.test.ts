import { err, ok } from "neverthrow";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
	fetchManifest,
	fetchPack,
	fetchSchedule,
	fetchSlide,
	pollPairing,
	startPairing,
} from "./api.ts";

const fetchMock = vi.fn<typeof fetch>();
const BASE = "https://api.example.com";

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
	vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
	vi.useRealTimers();
	fetchMock.mockReset();
	vi.unstubAllGlobals();
});

describe("api", () => {
	it("starts a pairing with a POST to the base URL", async () => {
		const body = { code: "abcd", pollSecret: "s", expiresAt: 5 };
		fetchMock.mockResolvedValue(jsonResponse(body));
		expect(await startPairing()).toEqual(ok(body));
		const [url, init] = fetchMock.mock.calls[0] ?? [];
		expect(url).toBe(`${BASE}/tv/pair/start`);
		expect(init?.method).toBe("POST");
	});

	it("posts the poll secret as the poll body", async () => {
		fetchMock.mockResolvedValue(jsonResponse({ status: "pending" }));
		await pollPairing("secret-1");
		const [url, init] = fetchMock.mock.calls[0] ?? [];
		expect(url).toBe(`${BASE}/tv/pair/poll`);
		expect(JSON.parse(init?.body as string)).toEqual({
			pollSecret: "secret-1",
		});
	});

	it("reads expired and unknown pollings from their error statuses", async () => {
		fetchMock.mockResolvedValueOnce(
			jsonResponse({ status: "expired" }, 410)
		);
		expect(await pollPairing("a")).toEqual(ok({ status: "expired" }));
		fetchMock.mockResolvedValueOnce(
			jsonResponse({ status: "unknown" }, 404)
		);
		expect(await pollPairing("a")).toEqual(ok({ status: "unknown" }));
	});

	it("fails a rate-limited poll with its status", async () => {
		fetchMock.mockResolvedValue(
			jsonResponse({ error: "rate-limited" }, 429)
		);
		expect(await pollPairing("a")).toEqual(
			err({ kind: "http", status: 429 })
		);
	});

	it("sends the Bearer header with the manifest request", async () => {
		const manifest = { version: 1, transition: "fade", slides: [] };
		fetchMock.mockResolvedValue(jsonResponse(manifest));
		expect(await fetchManifest("tok-1")).toEqual(ok(manifest));
		const [url, init] = fetchMock.mock.calls[0] ?? [];
		expect(url).toBe(`${BASE}/tv/manifest`);
		expect(new Headers(init?.headers).get("Authorization")).toBe(
			"Bearer tok-1"
		);
	});

	it("sends the Bearer header with the slide request and returns the blob", async () => {
		fetchMock.mockResolvedValue(new Response("<p>hi</p>"));
		const fetched = await fetchSlide("tok-2", "/tv/slide?id=abc");
		const blob = fetched._unsafeUnwrap();
		expect(blob).toBeInstanceOf(Blob);
		expect(await blob.text()).toBe("<p>hi</p>");
		const [url, init] = fetchMock.mock.calls[0] ?? [];
		expect(url).toBe(`${BASE}/tv/slide?id=abc`);
		expect(new Headers(init?.headers).get("Authorization")).toBe(
			"Bearer tok-2"
		);
	});

	it("maps 401 to unauthorized for the manifest and slides", async () => {
		fetchMock.mockImplementation(() =>
			Promise.resolve(new Response(null, { status: 401 }))
		);
		expect(await fetchManifest("x")).toEqual(err({ kind: "unauthorized" }));
		expect(await fetchSlide("x", "/tv/slide?id=a")).toEqual(
			err({ kind: "unauthorized" })
		);
	});

	it("fails other statuses so callers keep the last good slides", async () => {
		fetchMock.mockImplementation(() =>
			Promise.resolve(new Response(null, { status: 429 }))
		);
		expect(await fetchManifest("x")).toEqual(
			err({ kind: "http", status: 429 })
		);
		expect(await fetchSlide("x", "/tv/slide?id=a")).toEqual(
			err({ kind: "http", status: 429 })
		);
	});

	it("maps a 404 slide to missing", async () => {
		fetchMock.mockResolvedValue(new Response(null, { status: 404 }));
		expect(await fetchSlide("x", "/tv/slide?id=a")).toEqual(
			err({ kind: "missing" })
		);
	});

	it.each([
		"@evil.example/x",
		"//evil.example/x",
		"https://evil.example/tv/slide?id=1",
		"/other?id=1",
	])(
		"never sends the token for the foreign or non-slide source %s",
		async (source) => {
			expect(await fetchSlide("tok", source)).toEqual(
				err({ kind: "missing" })
			);
			expect(fetchMock).not.toHaveBeenCalled();
		}
	);

	it("accepts an absolute slide URL on the API origin", async () => {
		fetchMock.mockResolvedValue(new Response("ok"));
		await fetchSlide("tok", `${BASE}/tv/slide?id=1`);
		expect(fetchMock.mock.calls[0]?.[0]).toBe(`${BASE}/tv/slide?id=1`);
	});

	it("downloads the pack with the Bearer header and reads its version from the response header", async () => {
		fetchMock.mockResolvedValue(
			new Response(new Uint8Array([80, 75]), {
				status: 200,
				headers: { "X-Tv-Pack-Version": "7" },
			})
		);
		expect(await fetchPack("tok-1")).toEqual(
			ok({ zip: new Uint8Array([80, 75]), version: 7 })
		);
		const [url, init] = fetchMock.mock.calls[0] ?? [];
		expect(url).toBe(`${BASE}/tv/pack`);
		expect(new Headers(init?.headers).get("Authorization")).toBe(
			"Bearer tok-1"
		);
	});

	it("aborts the download when the caller's signal aborts", async () => {
		vi.useFakeTimers();
		const sent = stallingFetch();
		const controller = new AbortController();
		const result = fetchPack("t", controller.signal);
		controller.abort();
		expect(await result).toEqual(err({ kind: "network" }));
		expect(sent.signal?.aborted).toBe(true);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("reports no version when the header is missing or not a number", async () => {
		fetchMock.mockResolvedValueOnce(
			new Response(new Uint8Array([1]), { status: 200 })
		);
		expect(await fetchPack("t")).toEqual(
			ok({ zip: new Uint8Array([1]), version: undefined })
		);
		fetchMock.mockResolvedValueOnce(
			new Response(new Uint8Array([1]), {
				status: 200,
				headers: { "X-Tv-Pack-Version": "abc" },
			})
		);
		expect(await fetchPack("t")).toEqual(
			ok({ zip: new Uint8Array([1]), version: undefined })
		);
	});

	it("maps pack 401 and 404, and fails 429", async () => {
		fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }));
		expect(await fetchPack("t")).toEqual(err({ kind: "unauthorized" }));
		fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }));
		expect(await fetchPack("t")).toEqual(err({ kind: "missing" }));
		fetchMock.mockResolvedValueOnce(new Response(null, { status: 429 }));
		expect(await fetchPack("t")).toEqual(
			err({ kind: "http", status: 429 })
		);
	});
});

describe("fetchSchedule", () => {
	it("returns the XML and the version header with the Bearer header", async () => {
		fetchMock.mockResolvedValue(
			new Response("<s/>", {
				status: 200,
				headers: { "X-Tv-Schedule-Version": "4" },
			})
		);
		expect(await fetchSchedule("tok-1")).toEqual(
			ok({ xml: "<s/>", version: 4 })
		);
		const [url, init] = fetchMock.mock.calls[0] ?? [];
		expect(url).toBe(`${BASE}/tv/schedule`);
		expect(new Headers(init?.headers).get("Authorization")).toBe(
			"Bearer tok-1"
		);
	});

	it("reports no version when the header is missing", async () => {
		fetchMock.mockResolvedValue(new Response("<s/>", { status: 200 }));
		expect(await fetchSchedule("t")).toEqual(
			ok({ xml: "<s/>", version: undefined })
		);
	});

	it("maps 404 and 401, and fails 500", async () => {
		fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }));
		expect(await fetchSchedule("t")).toEqual(err({ kind: "missing" }));
		fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }));
		expect(await fetchSchedule("t")).toEqual(err({ kind: "unauthorized" }));
		fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
		expect(await fetchSchedule("t")).toEqual(
			err({ kind: "http", status: 500 })
		);
	});
});

/** A fetch that never answers until its signal aborts, like a half-open connection. */
function stallingFetch(): { signal: AbortSignal | undefined } {
	const sent: { signal: AbortSignal | undefined } = { signal: undefined };
	fetchMock.mockImplementation(
		(_url, init) =>
			new Promise((_resolve, reject) => {
				sent.signal = init?.signal ?? undefined;
				init?.signal?.addEventListener("abort", () => {
					reject(new DOMException("aborted", "AbortError"));
				});
			})
	);
	return sent;
}

describe("api timeouts", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("gives up on a stalled manifest, slide, pairing start and poll after 30 seconds", async () => {
		const calls = [
			() => fetchManifest("t"),
			() => fetchSlide("t", "/tv/slide?id=a"),
			() => startPairing(),
			() => pollPairing("s"),
		];
		for (const call of calls) {
			stallingFetch();
			const failure = call();
			await vi.advanceTimersByTimeAsync(29_999);
			expect(vi.getTimerCount()).toBe(1);
			await vi.advanceTimersByTimeAsync(1);
			const settled = await failure;
			expect(settled.isErr()).toBe(true);
			expect(vi.getTimerCount()).toBe(0);
		}
	});

	it("gives a pack download minutes, not 30 seconds", async () => {
		stallingFetch();
		const failure = fetchPack("t");
		await vi.advanceTimersByTimeAsync(30_000);
		expect(vi.getTimerCount()).toBe(1);
		await vi.advanceTimersByTimeAsync(270_000);
		expect(await failure).toEqual(err({ kind: "network" }));
		expect(vi.getTimerCount()).toBe(0);
	});

	it("also times out a body that stalls after the headers arrived", async () => {
		fetchMock.mockImplementation((_url, init) =>
			Promise.resolve({
				ok: true,
				status: 200,
				headers: new Headers(),
				blob: () =>
					new Promise((_resolve, reject) => {
						init?.signal?.addEventListener("abort", () => {
							reject(new DOMException("aborted", "AbortError"));
						});
					}),
			} as unknown as Response)
		);
		const failure = fetchSlide("t", "/tv/slide?id=a");
		await vi.advanceTimersByTimeAsync(30_000);
		expect(await failure).toEqual(err({ kind: "network" }));
		expect(vi.getTimerCount()).toBe(0);
	});

	it("aborts a manifest or slide request when the caller's signal aborts, and clears the timer on success", async () => {
		const sent = stallingFetch();
		const controller = new AbortController();
		const failure = fetchManifest("t", controller.signal);
		controller.abort();
		expect(await failure).toEqual(err({ kind: "network" }));
		expect(sent.signal?.aborted).toBe(true);
		expect(vi.getTimerCount()).toBe(0);
		fetchMock.mockReset();
		fetchMock.mockResolvedValue(new Response("<p/>"));
		const refetched = await fetchSlide(
			"t",
			"/tv/slide?id=a",
			controller.signal
		);
		expect(refetched.isOk()).toBe(true);
		fetchMock.mockResolvedValue(jsonResponse({ version: 1 }));
		await fetchManifest("t");
		expect(vi.getTimerCount()).toBe(0);
	});
});
