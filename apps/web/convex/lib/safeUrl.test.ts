import { describe, expect, it } from "vitest";

import {
	extractUrls,
	linkSegments,
	MAX_URLS_PER_TEXT,
	normalizeHttpUrl,
	parseSafeLinks,
} from "./safeUrl.ts";

describe("normalizeHttpUrl", () => {
	it("prepends https:// when there is no scheme", () => {
		expect(normalizeHttpUrl("linkedin.com/in/ada")).toBe(
			"https://linkedin.com/in/ada"
		);
		expect(normalizeHttpUrl("  example.com ")).toBe("https://example.com/");
	});
	it("keeps http and https", () => {
		expect(normalizeHttpUrl("http://example.com/x")).toBe(
			"http://example.com/x"
		);
		expect(normalizeHttpUrl("https://example.com/x?y=1")).toBe(
			"https://example.com/x?y=1"
		);
	});
	it("rejects every other scheme and garbage", () => {
		for (const bad of [
			"javascript:alert(1)",
			"data:text/html,hi",
			"blob:x",
			"mailto:a@b.c",
			"ht tp://x",
			"",
		]) {
			expect(normalizeHttpUrl(bad)).toBeNull();
		}
	});
});

describe("parseSafeLinks", () => {
	it("returns the normalized links", () => {
		const result = parseSafeLinks([{ label: "", url: "example.com" }]);
		expect(result.isOk() && result.value).toEqual([
			{ label: "", url: "https://example.com/" },
		]);
	});
	it("refuses a non-http link", () => {
		const result = parseSafeLinks([
			{ label: "x", url: "javascript:alert(1)" },
		]);
		expect(result.isErr() && result.error.type).toBe("LinkNotHttp");
	});
	it("refuses more than the maximum number of links", () => {
		const result = parseSafeLinks(
			Array.from({ length: 5 }, () => ({
				label: "",
				url: "https://a.b",
			}))
		);
		expect(result.isErr() && result.error.type).toBe("TooManyLinks");
	});
	it("refuses an over-long url or label", () => {
		const longUrl = parseSafeLinks([
			{ label: "", url: `https://a.b/${"x".repeat(2000)}` },
		]);
		expect(longUrl.isErr() && longUrl.error.type).toBe("LinkTooLong");
		const longLabel = parseSafeLinks([
			{ label: "x".repeat(201), url: "https://a.b" },
		]);
		expect(longLabel.isErr() && longLabel.error.type).toBe("LinkTooLong");
	});
});

describe("extractUrls", () => {
	it("finds http, https and www tokens", () => {
		expect(
			extractUrls(
				"see https://example.com/a and www.example.org, or http://example.net."
			)
		).toEqual([
			"https://example.com/a",
			"https://www.example.org/",
			"http://example.net/",
		]);
	});
	it("strips trailing punctuation and an unbalanced paren", () => {
		expect(extractUrls("(https://example.com/x)!")).toEqual([
			"https://example.com/x",
		]);
		expect(extractUrls("https://example.com/wiki/A_(b)")).toEqual([
			"https://example.com/wiki/A_(b)",
		]);
	});
	it("ignores other schemes and bare domains", () => {
		expect(extractUrls("javascript:alert(1) node.js example.com")).toEqual(
			[]
		);
	});
	it("dedupes and caps", () => {
		const many = Array.from(
			{ length: 30 },
			(_, index) => `https://example.com/${String(index)}`
		).join(" ");
		const urls = extractUrls(`${many} https://example.com/0`);
		expect(urls).toHaveLength(MAX_URLS_PER_TEXT);
		expect(urls[0]).toBe("https://example.com/0");
		expect(urls.at(-1)).toBe("https://example.com/19");
	});
	it("undefined and empty give nothing", () => {
		expect(extractUrls(undefined)).toEqual([]);
		expect(extractUrls("")).toEqual([]);
	});
});

describe("linkSegments", () => {
	it("splits text around links, keeping what was typed", () => {
		expect(linkSegments("go to www.example.com.")).toEqual([
			{ kind: "text", text: "go to " },
			{
				kind: "url",
				text: "www.example.com",
				url: "https://www.example.com/",
			},
			{ kind: "text", text: "." },
		]);
	});
	it("no links gives one text segment", () => {
		expect(linkSegments("plain")).toEqual([
			{ kind: "text", text: "plain" },
		]);
	});
	it("links past the cap stay text; a repeat of a linked url still links", () => {
		const many = Array.from(
			{ length: MAX_URLS_PER_TEXT + 1 },
			(_, index) => `https://example.com/${String(index)}`
		);
		const segments = linkSegments(`${many.join(" ")} ${many[0] ?? ""}`);
		const linked = segments.filter((part) => part.kind === "url");
		expect(linked).toHaveLength(MAX_URLS_PER_TEXT + 1);
		expect(segments.at(-1)).toEqual({
			kind: "url",
			text: "https://example.com/0",
			url: "https://example.com/0",
		});
		expect(
			segments.some(
				(part) => part.kind === "text" && part.text.includes("/20")
			)
		).toBe(true);
	});
});

describe("link token edges", () => {
	it("trims sentence and markdown punctuation around a link", () => {
		expect(extractUrls("(see https://example.com/x).")).toEqual([
			"https://example.com/x",
		]);
		expect(extractUrls("'https://example.com/x'")).toEqual([
			"https://example.com/x",
		]);
		expect(extractUrls('"https://example.com/x"')).toEqual([
			"https://example.com/x",
		]);
		expect(extractUrls("**https://example.com**")).toEqual([
			"https://example.com/",
		]);
		expect(
			extractUrls("https://example.com_ `https://example.org`")
		).toEqual(["https://example.com/", "https://example.org/"]);
		expect(extractUrls("{https://example.com}")).toEqual([
			"https://example.com/",
		]);
	});
	it("does not link a bare scheme", () => {
		expect(extractUrls("https://")).toEqual([]);
	});
	it("does not link a token inside another word or address", () => {
		expect(extractUrls("foo.www.example.com")).toEqual([]);
		expect(extractUrls("a@www.example.com")).toEqual([]);
		expect(extractUrls("xhttps://example.com")).toEqual([]);
	});
	it("needs a www host with a second label", () => {
		expect(extractUrls("see www.,")).toEqual([]);
		expect(extractUrls("www.example")).toEqual([]);
		expect(extractUrls("www.example.com/a")).toEqual([
			"https://www.example.com/a",
		]);
	});
	it("trims long runs of closing punctuation in linear time", () => {
		const parens = `https://example.com/${")".repeat(50_000)}`;
		const mixed = `https://example.com/${".)".repeat(25_000)}`;
		const start = performance.now();
		expect(extractUrls(parens)).toEqual(["https://example.com/"]);
		expect(extractUrls(mixed)).toEqual(["https://example.com/"]);
		expect(
			extractUrls("https://example.com/ " + ")".repeat(50_000))
		).toEqual(["https://example.com/"]);
		expect(performance.now() - start).toBeLessThan(500);
	});
	it("skips a token longer than the URL limit", () => {
		const long = `https://example.com/${"a".repeat(2000)}`;
		expect(extractUrls(long)).toEqual([]);
		expect(linkSegments(long).every((part) => part.kind === "text")).toBe(
			true
		);
	});
	it("skips a token the length cap cut, and links one that ends at the cap", () => {
		const cut = `https://example.com/${"a".repeat(1990)}/${"b".repeat(50)}`;
		expect(extractUrls(cut)).toEqual([]);
		expect(linkSegments(cut).every((part) => part.kind === "text")).toBe(
			true
		);
		const exact = `https://example.com/${"a".repeat(1980)}`;
		expect(exact).toHaveLength(2000);
		expect(extractUrls(`${exact} more`)).toEqual([exact]);
		const closing = `${exact}.`;
		expect(extractUrls(`"${closing}"`)).toEqual([exact]);
	});
});
