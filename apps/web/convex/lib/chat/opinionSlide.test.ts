import { describe, expect, it } from "vitest";

import { utcFromLocal } from "../time.ts";
import { qrSvg } from "../tv/slideBase.ts";

import type { DraftSource } from "./opinionDraft.ts";
import {
	opinionSlideHtml,
	type OpinionSlideContent,
	sharedLinks,
	slideSize,
	slideText,
} from "./opinionSlide.ts";

const SENT = utcFromLocal("2026-12-14T10:12:00+01:00[Europe/Zurich]");
const TITLE = "Which bookkeeping tool for a small company?";
const FONTS = [
	{ family: "Manrope", weights: "200 800", url: "assets/manrope.woff2" },
	{ family: "Azeret Mono", weights: "100 900", url: "assets/azeret.woff2" },
];
const INVITE = "https://example.com/join/abc";

function message(
	messageId: string,
	text: string,
	extra: Partial<DraftSource> = {}
): DraftSource {
	return {
		messageId,
		sentAt: SENT,
		text,
		senderName: "Ada Example",
		...extra,
	};
}

function content(
	messages: readonly DraftSource[],
	extra: Partial<OpinionSlideContent> = {}
): OpinionSlideContent {
	return { title: TITLE, messages, fonts: FONTS, ...extra };
}

/** Forty four-letter words: 199 characters, which lay out as 4 lines large, 4 medium, 3 small. */
const FORTY_WORDS = Array.from({ length: 40 }, () => "abcd").join(" ");

function thread(count: number): DraftSource[] {
	return Array.from({ length: count }, (_value, index) =>
		message(`m${index}`, FORTY_WORDS)
	);
}

describe("slideText", () => {
	it("drops emoji", () => {
		expect(slideText("Great 🎉 news 🇨🇭")).toBe("Great news");
	});

	it("drops WhatsApp markers around words, and leaves snake_case alone", () => {
		expect(slideText("*bold* and _it_ and ~no~ snake_case_name")).toBe(
			"bold and it and no snake_case_name"
		);
	});

	it("writes a link as its host, without www.", () => {
		expect(slideText("see https://www.example.com/x?y=1 now")).toBe(
			"see example.com now"
		);
	});

	it("keeps the punctuation after a link", () => {
		expect(
			slideText("We use https://a.example/start. (Or b.example/x)!")
		).toBe("We use a.example. (Or b.example)!");
	});

	it("writes a mention as an ellipsis", () => {
		expect(slideText("ping @someone please")).toBe("ping … please");
	});

	it("hides a name mentioned right after a bracket", () => {
		expect(slideText("yes (@Ada\u00a0Example) did")).toBe("yes … did");
	});

	it("hides every word of a mentioned name", () => {
		expect(slideText("ask @Ada\u00a0Example first")).toBe("ask … first");
	});

	it.each(["ada@example.com", "zoé@example.com", "o'ada@example.com"])(
		"writes the email address %s as an ellipsis",
		(address) => {
			expect(slideText(`mail ${address} today`)).toBe("mail … today");
		}
	);

	it.each([
		"+41 79 000 00 00",
		"+41\u00a079\u00a0000\u00a000\u00a000",
		"+41\u201179\u2011000\u201100\u201100",
		"+41 (0)79 000 00 00",
		"(000) 000-0000",
		"000/000 00 00",
		"000 / 000 00 00",
		"000 000  00 00",
		"00.00.00.00.00",
		"00/00/00/00/00",
		"06.12.34.00.00",
		"000'000'00'00",
	])("writes the phone number %j as an ellipsis", (phone) => {
		expect(slideText(`call ${phone} now`)).toBe("call … now");
	});

	it.each(["22.12.2026", "24.12.26", "2026-12-22"])(
		"hides a phone number after the date %s, and keeps the date",
		(date) => {
			expect(slideText(`on ${date} 000 000 00 00`)).toBe(
				`on ${date}\u00a0…`
			);
		}
	);

	it("hides a mention joined to the word before it", () => {
		expect(slideText("thanks@Ada\u00a0Example ok")).toBe("… ok");
	});

	it("hides a phone number a cut has shortened", () => {
		expect(slideText("call +41 79 000 …")).toBe("call …\u00a0…");
	});

	it.each(["2026-12-22 18:30", "22.12.2026 18:30", "120 000 francs", "1000"])(
		"leaves %j alone",
		(text) => {
			expect(slideText(text)).toBe(text);
		}
	);

	it("writes a profile link without a scheme as its host", () => {
		expect(slideText("I am example.com/in/ada-example there")).toBe(
			"I am example.com there"
		);
	});

	it("drops nested markers and keycap emoji", () => {
		expect(slideText("*_one_* 2\ufe0f\u20e3 two")).toBe("one 2 two");
	});

	it("keeps a closing cut mark on the line of the last word", () => {
		expect(slideText("The first part. …")).toBe("The first part.\u00a0…");
	});

	it("closes blank lines up", () => {
		expect(slideText("one\n\n\n  two  \n \nthree")).toBe("one\ntwo\nthree");
	});
});

describe("sharedLinks", () => {
	it("lists the unique hosts in order of first appearance, at most four", () => {
		expect(
			sharedLinks([
				"see https://www.example.com/a and https://example.com/b",
				"x http://shop.example/c",
				"https://a.example/1 https://b.example/2 https://c.example/3 https://d.example/4 https://e.example/5 https://f.example/6",
			])
		).toEqual(["example.com", "shop.example", "a.example", "b.example"]);
	});

	it("lists the host alone: no login, marker or cut mark", () => {
		expect(
			sharedLinks([
				"https://ada:pw@example.com/x *https://b.example* https://c.example…",
			])
		).toEqual(["example.com", "b.example", "c.example"]);
	});

	it("is empty without links", () => {
		expect(sharedLinks(["no link here"])).toEqual([]);
	});
});

describe("slideSize", () => {
	it("is large for a short thread", () => {
		expect(slideSize({ title: TITLE, messages: thread(2) })).toBe("large");
	});

	it("moves from large to medium to small to undefined as the thread grows", () => {
		const sizes = [2, 3, 4, 5].map((count) =>
			slideSize({ title: TITLE, messages: thread(count) })
		);
		expect(sizes).toEqual(["large", "medium", "small", undefined]);
	});

	it("counts a long title as the two lines the page shows of it", () => {
		const messages = thread(4);
		const twoLines = Array.from({ length: 10 }, () => "word").join(" ");
		const longTitle = Array.from({ length: 40 }, () => "word").join(" ");
		expect(slideSize({ title: longTitle, messages })).toBe(
			slideSize({ title: twoLines, messages })
		);
	});

	it("gives capitals and CJK more room than small letters", () => {
		const sizes = ["abcd", "ABCD", "\u4f60\u597d\u4f60\u597d"].map((word) =>
			slideSize({
				title: TITLE,
				messages: Array.from({ length: 4 }, (_value, index) =>
					message(
						`m${index}`,
						Array.from({ length: 40 }, () => word).join(" ")
					)
				),
			})
		);
		expect(sizes).toEqual(["small", undefined, undefined]);
	});

	it("measures the text that is printed, not the raw text", () => {
		const linked = `see https://example.com/${"q".repeat(180)}`;
		const messages = Array.from({ length: 5 }, (_value, index) =>
			message(`m${index}`, linked)
		);
		expect(slideSize({ title: TITLE, messages })).toBe("large");
	});
});

describe("opinionSlideHtml", () => {
	const html = opinionSlideHtml(
		content([message("a", "Hi all. 🎉"), message("b", "Hello back.")], {
			inviteUrl: INVITE,
		})
	);

	it("is a 3840x2160 page on true black with no gradient or opacity", () => {
		expect(html).toContain("width:3840px;height:2160px");
		expect(html).toContain("background:#000");
		expect(html).not.toMatch(/gradient|opacity/i);
	});

	it("uses only what Chrome 76 has: no gap, inset, aspect-ratio or overflow-wrap:anywhere", () => {
		expect(html).not.toMatch(
			/\bgap:|inset|aspect-ratio|overflow-wrap:anywhere/
		);
		expect(html).toContain("width:-webkit-fit-content;width:fit-content");
	});

	it("has no script and no emoji, and no em dash in its own text", () => {
		expect(html).not.toContain("<script");
		expect(html).not.toMatch(/\p{Extended_Pictographic}/u);
		expect(html).not.toContain("—");
	});

	it("prints the kicker with the month of the newest message, in the site's zone", () => {
		expect(html).toContain("From the J floor chat, Dec 2026");
	});

	it("takes the month from the site's zone, not UTC", () => {
		const newest = utcFromLocal("2027-01-01T00:30:00+01:00[Europe/Zurich]");
		const page = opinionSlideHtml(
			content([
				message("a", "Hi."),
				message("b", "Hey.", { sentAt: newest }),
			])
		);
		expect(page).toContain("From the J floor chat, Jan 2027");
	});

	it("writes each font as a face from the given list", () => {
		expect(html).toContain(
			'@font-face{font-family:"Manrope";font-style:normal;font-weight:200 800;src:url("assets/manrope.woff2") format("woff2")}'
		);
	});

	it("prints a title with line breaks on one line", () => {
		const page = opinionSlideHtml(
			content([message("a", "Hi."), message("b", "Hey.")], {
				title: "Hi all!\n\nWhich bank?",
			})
		);
		expect(page).toContain('<p class="ttl">Hi all! Which bank?</p>');
	});

	it("escapes the title and the message text", () => {
		const page = opinionSlideHtml(
			content(
				[
					message("a", "<script>alert(1)</script> & co"),
					message("b", "Fine."),
				],
				{ title: "<img src=x onerror=alert(1)>" }
			)
		);
		expect(page).not.toContain("<script>");
		expect(page).not.toContain("<img src=x");
		expect(page).toContain(
			"&lt;script&gt;alert(1)&lt;/script&gt; &amp; co"
		);
		expect(page).toContain("&lt;img src=x onerror=alert(1)&gt;");
	});

	it("prints no sender name", () => {
		const page = opinionSlideHtml(
			content([
				message("a", "One.", { senderName: "Ada Example" }),
				message("b", "Two.", { senderName: "Bo Sample" }),
			])
		);
		expect(page).not.toContain("Ada Example");
		expect(page).not.toContain("Bo Sample");
	});

	it("colours one speaker the same and two nameless speakers differently", () => {
		const page = opinionSlideHtml(
			content([
				message("a", "One.", { senderName: "", speaker: 1 }),
				message("b", "Two.", { senderName: "", speaker: 2 }),
				message("c", "Three.", { senderName: "", speaker: 1 }),
			])
		);
		const colours = [
			...page.matchAll(/style="background:(#[0-9a-f]+)"/g),
		].map((item) => item[1]);
		expect(colours).toEqual(["#1f4a7a", "#5b2f6b", "#1f4a7a"]);
	});

	it("has eight colours for eight speakers, the last two new", () => {
		const page = opinionSlideHtml(
			content(
				Array.from({ length: 8 }, (_value, index) =>
					message(`m${index}`, `Reply ${index}.`, {
						senderName: "",
						speaker: index,
					})
				)
			)
		);
		expect(page).toContain("#0f5561");
		expect(page).toContain("#54453a");
	});

	it("puts the first speaker's replies on the left and everyone else's on the right", () => {
		const page = opinionSlideHtml(
			content([
				message("a", "One.", { speaker: 1 }),
				message("b", "Two.", { speaker: 2 }),
				message("c", "Three.", { speaker: 1 }),
			])
		);
		expect(
			[...page.matchAll(/<p class="bub( r)?"/g)].map((item) => item[1])
		).toEqual([undefined, " r", undefined]);
	});

	it("writes a link as its host under Links shared", () => {
		const page = opinionSlideHtml(
			content([
				message("a", "See https://www.example.com/x now."),
				message("b", "Ok."),
			])
		);
		expect(page).toContain("Links shared");
		expect(page).toContain('<p class="lk">example.com</p>');
	});

	it("has no Links shared without a link", () => {
		expect(html).not.toContain("Links shared");
	});

	it("draws the invite QR, as inline SVG on white, for exactly the invite URL", () => {
		expect(html).toContain(`<div class="qr">${qrSvg(INVITE)}</div>`);
		expect(html).toContain("Join the chat");
	});

	it("leaves the QR and the join line out without an invite URL", () => {
		const page = opinionSlideHtml(
			content([message("a", "Hi."), message("b", "Hey.")])
		);
		expect(page).not.toContain('class="qr"');
		expect(page).not.toContain("Join the chat");
	});

	it("uses the size the thread fits, as the slide's class", () => {
		expect(html).toContain('class="slide large"');
		expect(opinionSlideHtml(content(thread(3)))).toContain(
			'class="slide medium"'
		);
	});
});
