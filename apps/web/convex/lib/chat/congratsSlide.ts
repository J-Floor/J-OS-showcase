import { err, ok, type Result } from "neverthrow";

import { escapeHtml } from "../../emails/escape.ts";
import type { ChatError } from "../errors/chat.ts";
import { eventLink } from "../events/link.ts";
import {
	bubbleCharEm,
	type FontFace,
	fontFaces,
	KICKER_CSS,
	linesOf,
	QR_CSS,
	qrSvg,
	RESET_CSS,
	titleCharEm,
} from "../tv/slideBase.ts";

import { cutsHiddenSpan, quotedRanges } from "./opinionDraft.ts";
import { slideText, slideTitle } from "./opinionSlide.ts";

// The congrats slide: a founder's milestone on the TV, the quote big, the
// ask and the sign-off QR at the bottom. 3840x2160, true black, the look of
// the opinion and event slides. The review sheet renders the same function as
// its preview, so this file imports no font data and no server module.

export type CongratsText = {
	founderName: string;
	quote: string;
	ask?: string | undefined;
};

export type CongratsSlideContent = CongratsText & {
	/** The link as the message posted it; the QR holds it only when it is http(s). */
	link?: string | undefined;
	/** The pack path of the picture, when there is one: a square on the left. */
	picture?: string | undefined;
	fonts: FontFace[];
};

const WORD = /[\p{L}\p{N}]/u;
const HTTP_LINK = /https?:\/\/[^\s<>"'`«»“”‘’]+/gi;
/** WhatsApp's marks around bold, italic or struck words. */
const MARKS = "*_~";
const SPACE = /\s/;
const HTTP_START = /^https?:\/\//i;
/** Punctuation that closes a link in a sentence. */
const LINK_STOPS = ".,;:!?]}…";

/** WhatsApp's own sites, whose links hold a phone number, but for the group invites. */
const WHATSAPP_HOST = /^(?:[^.]+\.)*(?:wa\.me|whatsapp\.com)\.?$/;
const GROUP_INVITE_HOST = "chat.whatsapp.com";

const SLIDE_WIDTH = 3440;
const PICTURE_SIZE = 1760;
const PICTURE_GAP = 200;
const TEXT_HEIGHT = 1760;
const KICKER_TEXT = "Congrats from J floor";
const KICKER_SIZE = 64;
const KICKER_LINE = 1.5;
const KICKER_MARGIN = 16;
const NAME_MARGIN = 48;
const NAME_LINE = 1.1;
const NAME_LARGE = 160;
const NAME_SMALL = 112;
const NAME_MAX_LINES = 3;
/** A name longer than this gets the small size: with a picture the column is narrower. */
const NAME_SHORT_WITH_PICTURE = 14;
const NAME_SHORT_WITHOUT_PICTURE = 30;
const QUOTE_MARGIN = 72;
const QUOTE_LINE = 1.25;
const QUOTE_SMALLEST = 84;
const ASK_SMALLEST = 56;
const QUOTE_LARGEST = 136;
const QUOTE_MEDIUM = 104;
const QUOTE_SIZES = [QUOTE_LARGEST, QUOTE_MEDIUM, QUOTE_SMALLEST];
const ASK_LARGEST = 72;
const ASK_SIZES = [ASK_LARGEST, ASK_SMALLEST];
const ASK_LINE = 1.35;
/** The ask's column stops this far short of its right edge: the gap to the QR. */
const ASK_PADDING = 120;
const QR_SIZE = 560;
const SEE_LABEL_SIZE = 64;
const SEE_LABEL_LINE = 1.4;
const SEE_LABEL_MARGIN = 28;
const SEE_HEIGHT = QR_SIZE + SEE_LABEL_SIZE * SEE_LABEL_LINE + SEE_LABEL_MARGIN;
const QUOTE_ASK_GAP = 60;

/** The link without what the sentence puts around it: closing punctuation, a bracket it did not open, the marks still open before it. */
function withoutSurroundings(link: string, before: string): string {
	const marks = marksStillOpen(before, link.charAt(0));
	let unopenedBrackets = link.split(")").length - link.split("(").length;
	let end = link.length;
	while (end > 0) {
		const last = link.charAt(end - 1);
		const isUnopenedBracket = last === ")" && unopenedBrackets > 0;
		if (isUnopenedBracket) unopenedBrackets -= 1;
		else if (!LINK_STOPS.includes(last) && !marks.has(last)) break;
		end -= 1;
	}
	return link.slice(0, end);
}

/** The marks opened and not closed on the last line of a text that `after` follows. As in WhatsApp, a mark inside a word or before a space opens nothing, and one closes only what stands between: "**" opens twice. */
function marksStillOpen(text: string, after: string): Set<string> {
	const line = text.slice(text.lastIndexOf("\n") + 1);
	const openedAt = new Map<string, number>();
	for (let index = 0; index < line.length; index += 1) {
		const mark = line.charAt(index);
		if (!MARKS.includes(mark)) continue;
		const isAfterWord = WORD.test(line.charAt(index - 1));
		const next = line.charAt(index + 1) || after;
		const opened = openedAt.get(mark);
		const hasTextBetween = opened !== undefined && opened < index - 1;
		if (hasTextBetween && !WORD.test(next)) openedAt.delete(mark);
		else if (!isAfterWord && !SPACE.test(next)) openedAt.set(mark, index);
	}
	return new Set(openedAt.keys());
}

/** A link the QR may hold: one the app takes as an event's link, without a login in it, and not one that opens a chat with a phone number. */
function scannable(link: string): string | undefined {
	const checked = eventLink(link);
	if (checked.isErr() || checked.value === undefined) return undefined;
	const url = new URL(checked.value);
	if (WHATSAPP_HOST.test(url.hostname) && url.hostname !== GROUP_INVITE_HOST)
		return undefined;
	return url.username === "" && url.password === ""
		? checked.value
		: undefined;
}

/** The first link of the messages that a QR may hold, or undefined. */
export function congratsLink(
	cited: readonly { text: string }[]
): string | undefined {
	for (const { text } of cited)
		for (const match of text.matchAll(HTTP_LINK)) {
			const before = text.slice(0, match.index);
			const link = scannable(withoutSurroundings(match[0], before));
			if (link !== undefined) return link;
		}
	return undefined;
}

/** What the page prints: the name on one line, the quote and the ask as the slide prints text. An ask with no words is left out. */
type Printed = { name: string; quote: string; ask: string | undefined };

function printedOf(text: CongratsText): Printed {
	const ask = text.ask === undefined ? "" : slideText(text.ask);
	return {
		name: slideTitle(text.founderName),
		quote: slideText(text.quote),
		ask: WORD.test(ask) ? ask : undefined,
	};
}

/** The layout the page takes: the sizes, or undefined when the text does not fit at the smallest. */
type Layout = {
	isNameLarge: boolean;
	quoteSize: number;
	askSize: number | undefined;
};

function isNameLarge(name: string, hasPicture: boolean): boolean {
	const short = hasPicture
		? NAME_SHORT_WITH_PICTURE
		: NAME_SHORT_WITHOUT_PICTURE;
	return name.length <= short;
}

/** The column's text width: the whole slide less the margins, less the picture and its gap. */
function columnWidth(hasPicture: boolean): number {
	return hasPicture ? SLIDE_WIDTH - PICTURE_SIZE - PICTURE_GAP : SLIDE_WIDTH;
}

/** Height of a kicker line or lines, in a column of `width`. */
function kickerHeight(text: string, width: number): number {
	return (
		linesOf(text, width / KICKER_SIZE, bubbleCharEm) *
		KICKER_SIZE *
		KICKER_LINE
	);
}

/** The first word of a name: the ask's kicker names the founder by it. */
function firstWordOf(name: string): string {
	return name.split(" ")[0] ?? "";
}

/** The ask block: its kicker and its text, in the ask's column. */
function askHeight(
	firstName: string,
	ask: string,
	size: number,
	width: number
): number {
	const kicker = kickerHeight(`${firstName}'s ask`, width) + KICKER_MARGIN;
	const lines = linesOf(ask, width / size, bubbleCharEm);
	return kicker + lines * size * ASK_LINE;
}

/** The lower block: the ask on the left, the QR on the right; the taller of the two. */
function lowerHeight(
	text: Printed,
	layout: Pick<Layout, "askSize">,
	width: number,
	hasQr: boolean
): number {
	const askWidth = width - (hasQr ? QR_SIZE : 0) - ASK_PADDING;
	const askBlock =
		text.ask === undefined || layout.askSize === undefined
			? 0
			: askHeight(
					firstWordOf(text.name),
					text.ask,
					layout.askSize,
					askWidth
				);
	return Math.max(askBlock, hasQr ? SEE_HEIGHT : 0);
}

/** The first quote size, then the first ask size, that leave the lower block room below the quote. Undefined when none does. */
function layoutOf(
	text: Printed,
	hasPicture: boolean,
	hasQr: boolean
): Layout | undefined {
	const width = columnWidth(hasPicture);
	const isLargeName = isNameLarge(text.name, hasPicture);
	const nameSize = isLargeName ? NAME_LARGE : NAME_SMALL;
	const nameLines = Math.min(
		NAME_MAX_LINES,
		linesOf(text.name, width / nameSize, titleCharEm)
	);
	const above =
		kickerHeight(KICKER_TEXT, width) +
		NAME_MARGIN +
		nameLines * nameSize * NAME_LINE;
	const askSizes: (number | undefined)[] =
		text.ask === undefined ? [undefined] : ASK_SIZES;
	for (const quoteSize of QUOTE_SIZES) {
		const quoteHeight =
			QUOTE_MARGIN +
			linesOf(text.quote, width / quoteSize, bubbleCharEm) *
				quoteSize *
				QUOTE_LINE;
		for (const askSize of askSizes) {
			const lower = lowerHeight(text, { askSize }, width, hasQr);
			const gap = lower === 0 ? 0 : QUOTE_ASK_GAP;
			if (above + quoteHeight + gap + lower <= TEXT_HEIGHT)
				return { isNameLarge: isLargeName, quoteSize, askSize };
		}
	}
	return undefined;
}

/** Why the text cannot go on a slide, or ok. A picture leaves the text less room. */
export function checkCongrats(
	cited: readonly { text: string }[],
	text: CongratsText,
	hasPicture: boolean
): Result<void, ChatError> {
	const printed = printedOf(text);
	if (!WORD.test(printed.name) || !WORD.test(printed.quote))
		return err({ type: "SuggestionCongratsMissing" });
	function isFound(part: string): boolean {
		return cited.some((message) => {
			const ranges = quotedRanges(message.text, part);
			return ranges !== null && !cutsHiddenSpan(message.text, ranges);
		});
	}
	if (!isFound(text.quote)) return err({ type: "SuggestionTextChanged" });
	if (
		text.ask !== undefined &&
		printed.ask !== undefined &&
		!isFound(text.ask)
	)
		return err({ type: "SuggestionTextChanged" });
	const hasQr = congratsLink(cited) !== undefined;
	return layoutOf(printed, hasPicture, hasQr) === undefined
		? err({ type: "SuggestionSlideTooLong" })
		: ok(undefined);
}

/** The congrats slide's page. Pure: the same content gives the same bytes. Every string is escaped here. */
export function congratsSlideHtml(content: CongratsSlideContent): string {
	const text = printedOf(content);
	const hasPicture = content.picture !== undefined;
	const qrUrl =
		content.link !== undefined && HTTP_START.test(content.link)
			? content.link
			: undefined;
	const layout = layoutOf(text, hasPicture, qrUrl !== undefined) ?? {
		isNameLarge: isNameLarge(text.name, hasPicture),
		quoteSize: QUOTE_SMALLEST,
		askSize: text.ask === undefined ? undefined : ASK_SMALLEST,
	};
	const firstName = firstWordOf(text.name);
	const picture =
		content.picture === undefined
			? ""
			: `<div class="pic"><img src="${escapeHtml(content.picture)}" alt=""></div>`;
	const ask =
		text.ask === undefined || layout.askSize === undefined
			? ""
			: `<div class="askb"><p class="kicker">${escapeHtml(firstName + "'s ask")}</p><p class="ask ask-${layout.askSize}">${escapeHtml(text.ask)}</p></div>`;
	const see =
		qrUrl === undefined
			? ""
			: `<div class="see"><p>See it</p><div class="qr">${qrSvg(qrUrl)}</div></div>`;
	return [
		"<!doctype html>",
		'<html lang="en">',
		'<head><meta charset="utf-8">',
		`<style>${fontFaces(content.fonts)}${CSS}</style>`,
		"</head>",
		'<body><main class="slide">',
		picture,
		'<section class="col">',
		`<p class="kicker">${KICKER_TEXT}</p>`,
		`<h1 class="name ${layout.isNameLarge ? "name-short" : "name-long"}">${escapeHtml(text.name)}</h1>`,
		`<p class="quote quote-${layout.quoteSize}">${escapeHtml(text.quote)}</p>`,
		`<div class="low">${ask}${see}</div>`,
		"</section></main></body></html>",
		"",
	].join("\n");
}

const CSS = [
	...RESET_CSS,
	".slide{display:flex;width:3840px;height:2160px;padding:200px;line-height:1.4}",
	".pic{flex:none;width:1760px;height:1760px;margin-right:200px;border-radius:24px;overflow:hidden}",
	".pic img{display:block;width:100%;height:100%;object-fit:cover}",
	".col{flex:1;min-width:0;height:1760px;display:flex;flex-direction:column}",
	KICKER_CSS,
	'.name{margin-top:48px;font-family:"Azeret Mono",monospace;font-weight:500;line-height:1.1;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden;word-break:break-word}',
	".name-short{font-size:160px}",
	".name-long{font-size:112px}",
	".quote{margin-top:72px;font-weight:600;line-height:1.25;white-space:pre-line;word-break:break-word}",
	".quote-136{font-size:136px}",
	".quote-104{font-size:104px}",
	".quote-84{font-size:84px}",
	".low{margin-top:auto;display:flex;align-items:flex-end}",
	`.askb{flex:1;min-width:0;padding-right:${ASK_PADDING}px}`,
	".askb .kicker{margin-bottom:16px}",
	`.ask{font-size:72px;line-height:${ASK_LINE};white-space:pre-line;word-break:break-word}`,
	".ask-56{font-size:56px}",
	".see{flex:none;text-align:left}",
	`.see p{font-size:${SEE_LABEL_SIZE}px;font-weight:700;margin-bottom:${SEE_LABEL_MARGIN}px}`,
	...QR_CSS,
	`.qr{width:${QR_SIZE}px;height:${QR_SIZE}px}`,
].join("");
