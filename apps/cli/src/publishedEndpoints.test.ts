import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { EXIT_FAILED, EXIT_NETWORK } from "./exitCodes.ts";
import {
	endpointsCachePath,
	loadPublishedEndpoints,
	parsePublishedEndpoints,
	PROD_APP_ORIGIN,
} from "./publishedEndpoints.ts";
import { scriptedFetch } from "./testSupport.ts";

const PUBLISHED = {
	convexUrl: "https://example.convex.cloud",
	siteUrl: "https://example.convex.site",
};

function freshCachePath(): string {
	return join(mkdtempSync(join(tmpdir(), "jfloor-endpoints-")), "prod.json");
}

describe("parsePublishedEndpoints", () => {
	it("accepts the two Convex URLs", () => {
		expect(parsePublishedEndpoints(PUBLISHED)._unsafeUnwrap()).toEqual(PUBLISHED);
	});

	it.each([
		{ name: "a foreign host", value: { ...PUBLISHED, siteUrl: "https://evil.example.com" } },
		{ name: "a non-https scheme", value: { ...PUBLISHED, convexUrl: "wss://example.convex.cloud" } },
		{ name: "a missing site URL", value: { convexUrl: PUBLISHED.convexUrl } },
		{ name: "not an object", value: "html" },
	])("refuses $name", ({ value }) => {
		expect(parsePublishedEndpoints(value)._unsafeUnwrapErr().exitCode).toBe(EXIT_FAILED);
	});
});

describe("loadPublishedEndpoints", () => {
	it("reads the app origin once, then answers from the private cache", async () => {
		const cachePath = freshCachePath();
		const first = scriptedFetch([{ status: 200, body: PUBLISHED }]);
		const deps = { origin: PROD_APP_ORIGIN, fetch: first.fetch, cachePath };
		const loaded = await loadPublishedEndpoints(deps);
		expect(loaded._unsafeUnwrap()).toEqual(PUBLISHED);
		expect(first.requests.map((request) => request.url)).toEqual([
			`${PROD_APP_ORIGIN}/jfloor-cli.json`,
		]);
		expect(JSON.parse(readFileSync(cachePath, "utf8"))).toEqual(PUBLISHED);

		const second = scriptedFetch([]);
		const again = await loadPublishedEndpoints({ ...deps, fetch: second.fetch });
		expect(again._unsafeUnwrap()).toEqual(PUBLISHED);
		expect(second.requests).toEqual([]);
	});

	it("refetches when the cache is unreadable", async () => {
		const cachePath = freshCachePath();
		writeFileSync(cachePath, "{not json");
		const fetched = scriptedFetch([{ status: 200, body: PUBLISHED }]);
		const result = await loadPublishedEndpoints({
			origin: PROD_APP_ORIGIN,
			fetch: fetched.fetch,
			cachePath,
		});
		expect(result._unsafeUnwrap()).toEqual(PUBLISHED);
		expect(fetched.requests).toHaveLength(1);
	});

	it("exits 1 when the app does not publish the file", async () => {
		const result = await loadPublishedEndpoints({
			origin: PROD_APP_ORIGIN,
			fetch: scriptedFetch([{ status: 404 }]).fetch,
			cachePath: freshCachePath(),
		});
		expect(result._unsafeUnwrapErr().exitCode).toBe(EXIT_FAILED);
		expect(result._unsafeUnwrapErr().message).toContain("HTTP 404");
	});

	it("exits 5 when the app cannot be reached and nothing is cached", async () => {
		const result = await loadPublishedEndpoints({
			origin: PROD_APP_ORIGIN,
			fetch: scriptedFetch([{ networkError: "offline" }]).fetch,
			cachePath: freshCachePath(),
		});
		expect(result._unsafeUnwrapErr().exitCode).toBe(EXIT_NETWORK);
	});
});

describe("endpointsCachePath", () => {
	it("keeps the cache under the CLI's cache folder", () => {
		expect(endpointsCachePath("/home/someone")).toBe(
			"/home/someone/.cache/jfloor/prod-endpoints.json"
		);
	});
});
