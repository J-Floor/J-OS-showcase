import { describe, expect, it, vi } from "vitest";

import { fetchPage, fetchPicture, jsonLdNodes, type Fetcher } from "./web.ts";

const PAGE_HOSTS = ["luma.com", "www.luma.com", "lu.ma"];
const LUMA_LINK = "https://luma.com/sample-event";
const PICTURE_HOSTS = ["images.lumacdn.com"];

const PICTURE_MAX = 8 * 1024 * 1024;
const PAGE_MAX = 2_000_000;

function html(body: string, status = 200): Response {
	return new Response(body, {
		status,
		headers: { "content-type": "text/html" },
	});
}

function redirect(location: string, status = 302): Response {
	return new Response(null, { status, headers: { location } });
}

/** A fetcher that answers each URL from a table; a missing URL is a network error. */
function routes(table: Record<string, () => Response>): Fetcher {
	return vi.fn((url: string) => {
		const answer = table[url];
		return answer
			? Promise.resolve(answer())
			: Promise.reject(new Error("no route"));
	});
}

describe("fetchPage", () => {
	it("follows up to three redirects, each one checked, and asks for no automatic redirect", async () => {
		const fetcher = routes({
			"https://lu.ma/sample-event": () =>
				redirect("https://luma.com/sample-event", 301),
			"https://luma.com/sample-event": () =>
				redirect("https://www.luma.com/sample-event"),
			"https://www.luma.com/sample-event": () =>
				redirect("https://luma.com/final"),
			"https://luma.com/final": () => html("<html>ok</html>"),
		});
		const page = await fetchPage(
			"https://lu.ma/sample-event",
			PAGE_HOSTS,
			fetcher
		);
		expect(page._unsafeUnwrap()).toBe("<html>ok</html>");
		expect(fetcher).toHaveBeenCalledTimes(4);
		const [, init] =
			(fetcher as unknown as { mock: { calls: [string, RequestInit][] } })
				.mock.calls[0] ?? [];
		expect(init?.redirect).toBe("manual");
		expect(init?.signal).toBeInstanceOf(AbortSignal);
	});
	it("refuses a redirect to another host without requesting it", async () => {
		const fetcher = routes({
			"https://luma.com/sample-event": () =>
				redirect("https://evil.example/x"),
		});
		const result = await fetchPage(
			"https://luma.com/sample-event",
			PAGE_HOSTS,
			fetcher
		);
		expect(result._unsafeUnwrapErr()).toEqual({ kind: "not-allowed" });
		expect(fetcher).toHaveBeenCalledTimes(1);
	});
	it("gives up after the third redirect", async () => {
		const fetcher = routes({
			"https://luma.com/a": () => redirect("https://luma.com/b"),
			"https://luma.com/b": () => redirect("https://luma.com/c"),
			"https://luma.com/c": () => redirect("https://luma.com/d"),
			"https://luma.com/d": () => redirect("https://luma.com/e"),
			"https://luma.com/e": () => html("never reached"),
		});
		const result = await fetchPage(
			"https://luma.com/a",
			PAGE_HOSTS,
			fetcher
		);
		expect(result._unsafeUnwrapErr()).toEqual({ kind: "redirects" });
		expect(fetcher).toHaveBeenCalledTimes(4);
	});
	it("refuses a body over 2 MB", async () => {
		const fetcher = routes({
			"https://luma.com/big": () => html("a".repeat(PAGE_MAX + 1)),
		});
		const result = await fetchPage(
			"https://luma.com/big",
			PAGE_HOSTS,
			fetcher
		);
		expect(result._unsafeUnwrapErr()).toEqual({ kind: "too-large" });
	});
	it("reads a page of exactly 2 MB", async () => {
		const fetcher = routes({
			"https://luma.com/edge": () => html("a".repeat(PAGE_MAX)),
		});
		const page = await fetchPage(
			"https://luma.com/edge",
			PAGE_HOSTS,
			fetcher
		);
		expect(page._unsafeUnwrap()).toHaveLength(PAGE_MAX);
	});
	it("reports a non-success status", async () => {
		const fetcher = routes({
			"https://luma.com/gone": () => html("", 500),
		});
		const page = await fetchPage(
			"https://luma.com/gone",
			PAGE_HOSTS,
			fetcher
		);
		expect(page._unsafeUnwrapErr()).toEqual({ kind: "status" });
	});
	it("reports a network error", async () => {
		const fetcher = routes({});
		const page = await fetchPage(
			"https://luma.com/none",
			PAGE_HOSTS,
			fetcher
		);
		expect(page._unsafeUnwrapErr()).toEqual({ kind: "network" });
	});
});

describe("jsonLdNodes", () => {
	it("finds the data after a letter that grows when lower-cased", () => {
		const page =
			'<title>İstanbul founders İİ</title><SCRIPT type="application/ld+json">{"@type":"Event","name":"One"}</SCRIPT>';
		expect(jsonLdNodes(page).map((node) => node.name)).toEqual(["One"]);
	});
	it("reads an object, an array and the members of @graph", () => {
		const page = [
			'<script type="application/ld+json">{"@type":"Event","name":"One"}</script>',
			'<script type="application/ld+json">[{"@type":"Event","name":"Two"}]</script>',
			'<script type="application/ld+json">{"@graph":[{"@type":"Event","name":"Three"}]}</script>',
		].join("\n");
		expect(jsonLdNodes(page).map((node) => node.name)).toEqual([
			"One",
			"Two",
			undefined,
			"Three",
		]);
	});
	it("skips a script whose JSON is broken and keeps the others", () => {
		const page = [
			'<script type="application/ld+json">{"@type": Event</script>',
			'<script type="application/ld+json">{"@type":"Event","name":"Kept"}</script>',
		].join("\n");
		expect(jsonLdNodes(page)).toEqual([{ "@type": "Event", name: "Kept" }]);
	});
	it("ignores scripts of another type", () => {
		expect(
			jsonLdNodes('<script type="text/javascript">{"name":"x"}</script>')
		).toEqual([]);
	});
});

describe("fetchPicture", () => {
	it("reads a JPEG from images.lumacdn.com", async () => {
		const fetcher = routes({
			"https://images.lumacdn.com/cover.jpg": () =>
				new Response(new Uint8Array([1, 2, 3]), {
					headers: { "content-type": "image/jpeg; charset=binary" },
				}),
		});
		const image = await fetchPicture(
			"https://images.lumacdn.com/cover.jpg",
			PICTURE_HOSTS,
			fetcher
		);
		expect(image._unsafeUnwrap()).toMatchObject({
			contentType: "image/jpeg",
			bytes: new Uint8Array([1, 2, 3]),
		});
	});
	it("refuses another host without requesting it", async () => {
		const fetcher = routes({});
		const result = await fetchPicture(
			"https://images.lumacdn.com.evil.example/x.jpg",
			PICTURE_HOSTS,
			fetcher
		);
		expect(result._unsafeUnwrapErr()).toEqual({ kind: "not-allowed" });
		expect(fetcher).not.toHaveBeenCalled();
	});
	it("refuses a type that is not a picture type", async () => {
		const fetcher = routes({
			"https://images.lumacdn.com/page.html": () =>
				new Response("<html>", {
					headers: { "content-type": "text/html" },
				}),
		});
		const result = await fetchPicture(
			"https://images.lumacdn.com/page.html",
			PICTURE_HOSTS,
			fetcher
		);
		expect(result._unsafeUnwrapErr()).toEqual({ kind: "unsupported" });
	});
	it("refuses a picture over 8 MiB", async () => {
		const fetcher = routes({
			"https://images.lumacdn.com/huge.png": () =>
				new Response(new Uint8Array(PICTURE_MAX + 1), {
					headers: { "content-type": "image/png" },
				}),
		});
		const result = await fetchPicture(
			"https://images.lumacdn.com/huge.png",
			PICTURE_HOSTS,
			fetcher
		);
		expect(result._unsafeUnwrapErr()).toEqual({ kind: "too-large" });
	});
});

describe("a page that holds anything", () => {
	it("reads 100,000 levels of @graph nesting without throwing", () => {
		const deep = `<script type="application/ld+json">${'{"@graph":'.repeat(100_000)}{}${"}".repeat(100_000)}</script>`;
		const started = performance.now();
		expect(() => jsonLdNodes(deep)).not.toThrow();
		expect(performance.now() - started).toBeLessThan(1000);
	});
	it("reads 2 MB of unclosed script tags in under a second", () => {
		const unclosed = '<script type="application/ld+json">x'.repeat(60_000);
		const started = performance.now();
		expect(jsonLdNodes(unclosed)).toEqual([]);
		expect(performance.now() - started).toBeLessThan(1000);
	});
	it("a fetcher that throws instead of rejecting is a page that could not be read", async () => {
		const result = await fetchPage(LUMA_LINK, PAGE_HOSTS, throwingFetcher);
		expect(result.isErr()).toBe(true);
	});
	it("a body that throws when read is a page that could not be read", async () => {
		const result = await fetchPage(LUMA_LINK, PAGE_HOSTS, bodyThrowing);
		expect(result.isErr()).toBe(true);
	});
});

/** A fetcher that throws instead of returning a promise. */
function throwingFetcher(): Promise<Response> {
	throw new Error("sync failure");
}

/** A fetcher whose response has a body that throws when read. */
function bodyThrowing(): Promise<Response> {
	const response = html("ok");
	Object.defineProperty(response, "body", {
		get() {
			throw new Error("body gone");
		},
	});
	return Promise.resolve(response);
}
