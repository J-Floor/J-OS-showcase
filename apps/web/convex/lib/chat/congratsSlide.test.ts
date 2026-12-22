import { describe, expect, it } from "vitest";

import { qrSvg } from "../tv/slideBase.ts";

import {
	checkCongrats,
	congratsLink,
	congratsSlideHtml,
	type CongratsSlideContent,
} from "./congratsSlide.ts";

const FONTS = [
	{ family: "Manrope", weights: "200 800", url: "assets/manrope.woff2" },
	{ family: "Azeret Mono", weights: "100 900", url: "assets/azeret.woff2" },
];
const LINK = "https://luma.com/sample-event";
const PICTURE = "assets/congrats/picture.jpg";
/** 60 words of 4 letters: 300 characters, 7 lines at 136 px with no QR, 5 lines at 84 px with one. */
const LONG_QUOTE = Array.from({ length: 60 }, () => "abcd").join(" ");
const SAID =
	"We can now stream robot data anywhere in the world at full speed!";
const CITED = [
	{ text: "Congrats on the seed round" },
	{ text: `${SAID} Thanks all. ${LINK}` },
];

function content(
	extra: Partial<CongratsSlideContent> = {}
): CongratsSlideContent {
	return {
		founderName: "Ada Example",
		quote: SAID,
		ask: "If you know a warehouse with robots, an intro would help us a lot.",
		link: LINK,
		fonts: FONTS,
		...extra,
	};
}

describe("congratsLink", () => {
	it("is the first http(s) link of the messages, in order", () => {
		expect(
			congratsLink([
				{ text: "no link here" },
				{ text: "see https://example.com/a and http://example.com/b" },
				{ text: "later https://example.com/c" },
			])
		).toBe("https://example.com/a");
	});

	it("leaves out the full stop that closes the sentence", () => {
		expect(congratsLink([{ text: `Read ${LINK}.` }])).toBe(LINK);
	});

	it.each([
		["We launched (https://example.com/launch)"],
		["*https://example.com/launch*"],
		["_https://example.com/launch_!"],
		["<https://example.com/launch>"],
		["“https://example.com/launch”"],
		["see [https://example.com/launch]…"],
		["*_https://example.com/launch_*"],
		["`https://example.com/launch`"],
		["‘https://example.com/launch’"],
		["*Big news: https://example.com/launch*"],
		["_We launched https://example.com/launch_"],
		["*(https://example.com/launch)*"],
		["**https://example.com/launch**"],
		["__https://example.com/launch__"],
		["**(https://example.com/launch)**"],
		["*Big *https://example.com/launch*"],
		["*_Big_ news: https://example.com/launch*"],
	])("leaves out what stands around the link in %j", (text) => {
		expect(congratsLink([{ text }])).toBe("https://example.com/launch");
	});

	it("keeps a bracket or an underscore that belongs to the link", () => {
		expect(congratsLink([{ text: "https://example.com/a_(b)" }])).toBe(
			"https://example.com/a_(b)"
		);
		expect(congratsLink([{ text: "(https://example.com/a_(b))" }])).toBe(
			"https://example.com/a_(b)"
		);
		expect(congratsLink([{ text: "https://example.com/a_" }])).toBe(
			"https://example.com/a_"
		);
	});

	it.each([
		["*Big* news https://example.com/a*"],
		["*Big news\nhttps://example.com/a*"],
		["* a list item https://example.com/a*"],
		["2*3 is six https://example.com/a*"],
	])("keeps a mark that nothing before the link opened in %j", (text) => {
		expect(congratsLink([{ text }])).toBe("https://example.com/a*");
	});

	it("passes over a link with a login, and one too long for a QR", () => {
		const long = `https://example.com/${"q".repeat(2400)}`;
		expect(
			congratsLink([
				{ text: `${long} https://ada:pw@example.com/x` },
				{ text: LINK },
			])
		).toBe(LINK);
		expect(congratsLink([{ text: long }])).toBeUndefined();
	});

	it.each([
		{ host: "wa.me", path: "4100" },
		{ host: "WA.me", path: "4100?text=hi" },
		{ host: "wa.me.", path: "4100" },
		{ host: "api.whatsapp.com", path: "send?phone=4100" },
		{ host: "web.whatsapp.com", path: "send?phone=4100" },
		{ host: "whatsapp.com", path: "send?phone=4100" },
	])("passes over a link that holds a phone number: %j", ({ host, path }) => {
		const phoneLink = `https://${host}/${path}`;
		expect(congratsLink([{ text: `${phoneLink} or ${LINK}` }])).toBe(LINK);
		expect(congratsLink([{ text: phoneLink }])).toBeUndefined();
	});

	it.each(["chat.whatsapp.com", "notwa.me", "notwhatsapp.com"])(
		"keeps a link on %s, which holds no phone number",
		(host) => {
			const link = `https://${host}/sample`;
			expect(congratsLink([{ text: link }])).toBe(link);
		}
	);

	it("is undefined without an http(s) link", () => {
		expect(
			congratsLink([
				{ text: "see example.com/in/ada" },
				{ text: "www.example.com" },
			])
		).toBeUndefined();
	});
});

describe("checkCongrats", () => {
	it("needs more room when there is a picture", () => {
		const quote = "word ".repeat(60).trim();
		const text = { founderName: "Ada Example", quote };
		const cited = [{ text: `${quote} https://example.com/launch` }];
		expect(checkCongrats(cited, text, false).isOk()).toBe(true);
		expect(checkCongrats(cited, text, true)._unsafeUnwrapErr()).toEqual({
			type: "SuggestionSlideTooLong",
		});
	});

	it("refuses a quote that starts inside a contact detail", () => {
		const cited = [{ text: "Thanks @Ada\u00a0Example for the launch" }];
		const text = { founderName: "Bo", quote: "Example for the launch" };
		expect(checkCongrats(cited, text, false)._unsafeUnwrapErr()).toEqual({
			type: "SuggestionTextChanged",
		});
	});

	it("is ok when the quote is in one cited message", () => {
		const result = checkCongrats(
			CITED,
			{
				founderName: "Ada Example",
				quote: SAID,
			},
			false
		);
		expect(result.isOk()).toBe(true);
	});

	it("accepts a quote cut with … where the words were left out", () => {
		const result = checkCongrats(
			CITED,
			{
				founderName: "Ada Example",
				quote: "stream robot data … at full speed!",
			},
			false
		);
		expect(result.isOk()).toBe(true);
	});

	it("asks for the founder and the quote when either is blank", () => {
		for (const text of [
			{ founderName: "  ", quote: SAID },
			{ founderName: "Ada Example", quote: " " },
			{ founderName: "Ada Example", quote: "🎉" },
		]) {
			expect(
				checkCongrats(CITED, text, false)._unsafeUnwrapErr()
			).toEqual({
				type: "SuggestionCongratsMissing",
			});
		}
	});

	it("refuses a quote that no cited message says in order", () => {
		const result = checkCongrats(
			CITED,
			{
				founderName: "Ada Example",
				quote: "full speed! We can now",
			},
			false
		);
		expect(result._unsafeUnwrapErr()).toEqual({
			type: "SuggestionTextChanged",
		});
	});

	it("refuses an ask that no cited message says", () => {
		const result = checkCongrats(
			CITED,
			{
				founderName: "Ada Example",
				quote: SAID,
				ask: "Please invent an intro.",
			},
			false
		);
		expect(result._unsafeUnwrapErr()).toEqual({
			type: "SuggestionTextChanged",
		});
	});

	it("counts a name of more than 3 lines as 3, since the page clamps it", () => {
		const result = checkCongrats(
			CITED,
			{
				founderName: "Ada ".repeat(250).trim(),
				quote: SAID,
			},
			false
		);
		expect(result.isOk()).toBe(true);
	});

	it("refuses a quote that fits at no size", () => {
		const cited = [{ text: `${LONG_QUOTE} ${"efgh ".repeat(400)}` }];
		const result = checkCongrats(
			cited,
			{
				founderName: "Ada Example",
				quote: `${LONG_QUOTE} ${"efgh ".repeat(400).trim()}`,
			},
			false
		);
		expect(result._unsafeUnwrapErr()).toEqual({
			type: "SuggestionSlideTooLong",
		});
	});
});

describe("congratsSlideHtml", () => {
	const html = congratsSlideHtml(content());

	it("is a 3840x2160 page on true black with no gradient or opacity", () => {
		expect(html).toContain("width:3840px;height:2160px");
		expect(html).toContain("background:#000");
		expect(html).not.toMatch(/gradient|opacity/i);
	});

	it("uses only what Chrome 76 has, and no script", () => {
		expect(html).not.toMatch(
			/\bgap:|inset|aspect-ratio|overflow-wrap:anywhere/
		);
		expect(html).not.toContain("<script");
	});

	it("has no emoji and no em dash in its own text", () => {
		expect(html).not.toMatch(/\p{Extended_Pictographic}/u);
		expect(html).not.toContain("—");
	});

	it("prints the kicker, the name, the quote and the ask's kicker by first name", () => {
		expect(html).toContain(">Congrats from J floor</p>");
		expect(html).toContain(">Ada Example</h1>");
		expect(html).toContain(SAID);
		expect(html).toContain(">Ada&#39;s ask</p>");
		expect(html).toContain("If you know a warehouse with robots");
	});

	it("leaves out the ask block without an ask", () => {
		const page = congratsSlideHtml(content({ ask: undefined }));
		expect(page).not.toContain("ask</p>");
		expect(page).toContain("See it");
	});

	it("draws the QR for the link, as SVG on white, under See it", () => {
		expect(html).toContain("See it");
		expect(html).toContain(`<div class="qr">${qrSvg(LINK)}</div>`);
	});

	it("leaves the QR and See it out without a link", () => {
		const page = congratsSlideHtml(content({ link: undefined }));
		expect(page).not.toContain('class="qr"');
		expect(page).not.toContain("See it");
	});

	it("leaves the QR out for a link that is not http(s)", () => {
		const page = congratsSlideHtml(
			content({ link: "javascript:alert(1)" })
		);
		expect(page).not.toContain('class="qr"');
		expect(page).not.toContain("javascript");
	});

	it("shows the picture on the left when there is one, and no picture block without", () => {
		expect(congratsSlideHtml(content({ picture: PICTURE }))).toContain(
			`<img src="${PICTURE}" alt="">`
		);
		expect(html).not.toContain("<img");
	});

	it("loads the fonts it is given, each file in its own url", () => {
		expect(html).toContain(
			'src:url("assets/manrope.woff2") format("woff2")'
		);
		expect(html).toContain(
			'src:url("assets/azeret.woff2") format("woff2")'
		);
	});

	it("escapes the founder, the quote, the ask and the link", () => {
		const page = congratsSlideHtml(
			content({
				founderName: '<img src=x onerror="a">',
				quote: "<script>x</script> & co",
				ask: 'a" onload="b',
				link: 'https://example.com/?q="><svg onload=1>',
			})
		);
		expect(page).not.toContain("<script");
		expect(page).not.toContain("<img src=x");
		expect(page).not.toContain('" onload="');
		expect(page).toContain("&lt;img src=x onerror=&quot;a&quot;&gt;");
		expect(page).toContain("&lt;script&gt;x&lt;/script&gt; &amp; co");
	});

	it("is the same page for the same content", () => {
		expect(congratsSlideHtml(content())).toBe(congratsSlideHtml(content()));
	});
});

describe("congratsSlideHtml sizes", () => {
	it("gives a short quote 136 px", () => {
		expect(congratsSlideHtml(content())).toContain(
			'class="quote quote-136"'
		);
	});

	it("keeps 136 px for a long quote while the QR is not there", () => {
		const page = congratsSlideHtml(
			content({ quote: LONG_QUOTE, ask: undefined, link: undefined })
		);
		expect(page).toContain('class="quote quote-136"');
	});

	it("drops to 84 px for the same quote once the QR takes the lower block", () => {
		const page = congratsSlideHtml(
			content({ quote: LONG_QUOTE, ask: undefined })
		);
		expect(page).toContain('class="quote quote-84"');
	});

	it("gives a name over 30 characters the smaller size without a picture, over 14 with one", () => {
		const name = "Founders breakfast";
		expect(congratsSlideHtml(content({ founderName: name }))).toContain(
			'class="name name-short"'
		);
		expect(
			congratsSlideHtml(content({ founderName: name, picture: PICTURE }))
		).toContain('class="name name-long"');
	});
});
