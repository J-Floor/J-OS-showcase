import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as module_ from "./events.ts";

const environment = { CONVEX_SITE_URL: "https://convex.example.com" };
const UPSTREAM = "https://convex.example.com/website/events";

let stored: Map<string, Response>;
let cache: { match: ReturnType<typeof vi.fn>; put: ReturnType<typeof vi.fn> };
let pending: Promise<unknown>[];

beforeEach(() => {
	stored = new Map();
	cache = {
		match: vi.fn((key: Request) =>
			Promise.resolve(stored.get(key.url)?.clone())
		),
		put: vi.fn((key: Request, response: Response) => {
			stored.set(key.url, response);
			return Promise.resolve();
		}),
	};
	vi.stubGlobal("caches", { default: cache });
	pending = [];
});
afterEach(() => vi.unstubAllGlobals());

function get(
	url = "https://site.example.com/api/events",
	environment_: { CONVEX_SITE_URL?: string } = environment
) {
	return module_.onRequestGet({
		request: new Request(url),
		env: environment_,
		waitUntil: (promise) => {
			pending.push(promise);
		},
	});
}

describe("GET /api/events", () => {
	it("fetches the fixed upstream URL on a miss and stores the answer", async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValue(new Response('[{"id":"a"}]'));
		vi.stubGlobal("fetch", fetchMock);
		const response = await get();
		await Promise.all(pending);
		expect(fetchMock).toHaveBeenCalledWith(UPSTREAM);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual([{ id: "a" }]);
		expect(response.headers.get("Content-Type")).toBe("application/json");
		expect(response.headers.get("Cache-Control")).toBe(
			"public, max-age=300"
		);
		expect(cache.put).toHaveBeenCalledTimes(1);
		const [key, stored_] = cache.put.mock.calls[0] as [Request, Response];
		expect(key.url).toBe("https://site.example.com/api/events");
		expect(stored_.headers.get("Cache-Control")).toBe(
			"public, max-age=300"
		);
		expect(await stored_.json()).toEqual([{ id: "a" }]);
	});

	it("answers a hit from the cache without calling the upstream", async () => {
		stored.set(
			"https://site.example.com/api/events",
			new Response('[{"id":"cached"}]', {
				headers: { "Content-Type": "application/json" },
			})
		);
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const response = await get();
		expect(fetchMock).not.toHaveBeenCalled();
		expect(await response.json()).toEqual([{ id: "cached" }]);
	});

	it("uses one cache key whatever the visitor's query string", async () => {
		const fetchMock = vi.fn(() => Promise.resolve(new Response("[]")));
		vi.stubGlobal("fetch", fetchMock);
		await get("https://site.example.com/api/events?bust=1");
		await Promise.all(pending);
		await get("https://site.example.com/api/events?bust=2");
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(fetchMock).toHaveBeenCalledWith(UPSTREAM);
		const keys = cache.match.mock.calls.map(
			([key]) => (key as Request).url
		);
		expect(keys).toEqual([
			"https://site.example.com/api/events",
			"https://site.example.com/api/events",
		]);
	});

	it("answers 503 and caches nothing when the upstream rejects", async () => {
		vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
		const response = await get();
		await Promise.all(pending);
		expect(response.status).toBe(503);
		expect(response.headers.get("Cache-Control")).toBe("no-store");
		expect(cache.put).not.toHaveBeenCalled();
	});

	it("answers 503 and caches nothing when the upstream is not OK", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue(new Response("no", { status: 500 }))
		);
		const response = await get();
		await Promise.all(pending);
		expect(response.status).toBe(503);
		expect(response.headers.get("Cache-Control")).toBe("no-store");
		expect(cache.put).not.toHaveBeenCalled();
	});

	it("answers 503 when reading the upstream body fails", async () => {
		const upstream = new Response("[]");
		vi.spyOn(upstream, "text").mockRejectedValue(new Error("cut off"));
		vi.stubGlobal("fetch", vi.fn().mockResolvedValue(upstream));
		const response = await get();
		await Promise.all(pending);
		expect(response.status).toBe(503);
		expect(response.headers.get("Cache-Control")).toBe("no-store");
		expect(cache.put).not.toHaveBeenCalled();
	});

	it("answers 503 when the cache write throws", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue(new Response('[{"id":"a"}]'))
		);
		cache.put.mockImplementation(() => {
			throw new Error("cache unavailable");
		});
		const response = await get();
		await Promise.all(pending);
		expect(response.status).toBe(503);
		expect(response.headers.get("Cache-Control")).toBe("no-store");
		expect(stored.size).toBe(0);
	});

	it("answers 503 when the upstream URL is not configured", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const response = await get(undefined, {});
		expect(fetchMock).not.toHaveBeenCalled();
		expect(response.status).toBe(503);
		expect(response.headers.get("Cache-Control")).toBe("no-store");
		expect(cache.put).not.toHaveBeenCalled();
	});

	it("exposes only the GET handler", () => {
		expect(Object.keys(module_)).toEqual(["onRequestGet"]);
	});
});
