import { describe, expect, it, vi } from "vitest";

import { refuseFetch, RefusedWebSocket } from "./networkGuard.ts";

// Sequential by default: each test below sees the guard that the one before left behind.
describe("the network guard that setup.ts installs", () => {
	it("fetch fails at once and names the URL it was asked for", async () => {
		await expect(fetch("https://api.example.com/v1/items")).rejects.toThrow(
			"Network access is blocked in tests: fetch https://api.example.com/v1/items"
		);
	});

	it("a Request names its URL too", async () => {
		await expect(
			fetch(new Request("https://api.example.com/v1/ping"))
		).rejects.toThrow("fetch https://api.example.com/v1/ping");
	});

	it("WebSocket, EventSource and XMLHttpRequest cannot be opened", () => {
		expect(() => new WebSocket("wss://ws.example.com/live")).toThrow(
			"WebSocket wss://ws.example.com/live"
		);
		expect(() => new EventSource("https://sse.example.com/feed")).toThrow(
			"EventSource https://sse.example.com/feed"
		);
		expect(() => new XMLHttpRequest()).toThrow("XMLHttpRequest");
	});

	it("a test that stubs fetch gets its own stub while it runs", async () => {
		vi.stubGlobal("fetch", () => Promise.resolve(new Response("{}")));
		const response = await fetch("https://api.example.com/v1/items");
		expect(await response.text()).toBe("{}");
	});

	it("after a test that stubbed fetch, the guard is back", async () => {
		await expect(fetch("https://api.example.com/after")).rejects.toThrow(
			"fetch https://api.example.com/after"
		);
	});

	it("a test that assigns fetch directly gets the guard back afterwards", () => {
		globalThis.fetch = () => Promise.resolve(new Response(""));
		expect(globalThis.fetch).not.toBe(refuseFetch);
	});

	it("after an assignment, the guard is back", async () => {
		await expect(fetch("https://api.example.com/assigned")).rejects.toThrow(
			"fetch https://api.example.com/assigned"
		);
	});

	it("the exported stand-ins are the ones installed", () => {
		expect(globalThis.WebSocket).toBe(
			RefusedWebSocket as unknown as typeof WebSocket
		);
	});
});
