import { describe, expect, it, vi } from "vitest";

import type { WebsiteEvent } from "../events.ts";

import { websiteEventsResponse } from "./websiteEvents.ts";

const EVENTS: WebsiteEvent[] = [
	{
		name: "Open night",
		description: "Demos and drinks.",
		startsAt: Date.UTC(2026, 11, 3, 17),
		endsAt: Date.UTC(2026, 11, 3, 20),
		link: "https://example.com/rsvp",
	},
	{
		name: "Workshop",
		description: undefined,
		startsAt: Date.UTC(2026, 11, 10, 17),
		endsAt: Date.UTC(2026, 11, 10, 19),
		link: undefined,
	},
];

describe("websiteEventsResponse", () => {
	it("returns the events as cacheable JSON and loads once", async () => {
		const load = vi.fn(() => Promise.resolve(EVENTS));
		const response = await websiteEventsResponse(load);
		expect(response.status).toBe(200);
		expect(response.headers.get("Content-Type")).toBe("application/json");
		expect(response.headers.get("Cache-Control")).toBe(
			"public, max-age=300, stale-while-revalidate=3600"
		);
		expect(await response.json()).toEqual(EVENTS);
		expect(load).toHaveBeenCalledTimes(1);
	});

	it("answers 503 uncached when the load throws", async () => {
		const load = vi.fn(() => Promise.reject(new Error("boom")));
		const response = await websiteEventsResponse(load);
		expect(response.status).toBe(503);
		expect(response.headers.get("Cache-Control")).toBe("no-store");
		expect(await response.text()).toBe('{"error":"unavailable"}');
		expect(load).toHaveBeenCalledTimes(1);
	});
});
