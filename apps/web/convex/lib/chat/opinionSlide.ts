import { escapeHtml } from "../../emails/escape.ts";
import { LOCALE, SITE_TIMEZONE } from "../time.ts";
import {
	fontFaces,
	type FontFace,
	KICKER_CSS,
	QR_CSS,
	qrSvg,
	RESET_CSS,
	WORDMARK,
} from "../tv/slideBase.ts";

import type { DraftSource } from "./opinionDraft.ts";

// The slide a chat opinion gets on the TV: the talk on the left (the kicker,
// the title, the replies as bubbles), the wordmark, shared links and the invite
// QR on the right. 3840x2160, true black, the same look as the event slide.
// Runs on the TV's Chrome 76 in a sandboxed frame: no flex gap, no inset, no
// scripts. The review sheet renders the same function as its preview.

export type SlideSize = "large" | "medium" | "small";

export type OpinionSlideContent = {
	title: string;
	messages: readonly DraftSource[];
	inviteUrl?: string | undefined;
	fonts: FontFace[];
};

const TALK_WIDTH = 2440;
const TALK_HEIGHT = 1760;
const KICKER_HEIGHT = 96;
const TITLE_SIZE = 104;
const TITLE_LINE_PX = 119.6;
const TITLE_MARGIN_TOP = 32;
const TITLE_MARGIN_BOTTOM = 56;
const TITLE_MAX_LINES = 2;
const TITLE_CHAR_EM = 0.62;
const BUBBLE_MAX_WIDTH = 2200;
const BUBBLE_LINE_HEIGHT = 1.4;
const BUBBLE_CHAR_EM = 0.56;
const CAPITAL_CHAR_EM = 0.76;
const WIDEST_CHAR_EM = 1;
const CJK_CHAR_EM = 1.05;
const SPEAKER_COLOURS = [
	"#1f4a7a",
	"#5b2f6b",
	"#1d5a45",
	"#7a3b1c",
	"#74263d",
	"#4d4a1a",
	"#0f5561",
	"#54453a",
];
const LINKS_MAX = 4;
const ELLIPSIS = "…";

type BubbleStyle = {
	font: number;
	padX: number;
	padY: number;
	margin: number;
};

const BUBBLE_STYLES: Record<SlideSize, BubbleStyle> = {
	large: { font: 72, padX: 56, padY: 36, margin: 32 },
	medium: { font: 56, padX: 52, padY: 32, margin: 32 },
	small: { font: 48, padX: 44, padY: 24, margin: 24 },
};

const SIZE_ORDER: SlideSize[] = ["large", "medium", "small"];

/** A link: with a scheme, with `www.`, or a bare host with a path (`example.com/in/ada`), which may name a person. */
const LINK = /\b(?:https?:\/\/|www\.)\S+|\b(?:[a-z0-9-]+\.)+[a-z]{2,}\/\S*/gi;
/** The characters a host may have, from its start. */
const HOST = /^[\p{L}\p{N}.-]*[\p{L}\p{N}]/u;
/** Text up to an ordinary space. The bot joins a mentioned name's words with non-breaking spaces, so the whole name is one run. */
const SPACED_RUN = /[^ \t\n]+/g;
/** Digits with anything a phone number is written with between them. */
const DIGIT_RUN = /[+(]?\d(?:[\s()./'\u2019\u2010-\u2015-]*\d){5,}/g;
const DATE_START =
	/^(?:\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{2,4})(?![./]?\d)/;
/** A phone number has at least this many digits; one that starts with + or 0 counts earlier, since a cut may have shortened it. */
const PHONE_DIGITS = 9;
const EMOJI =
	/\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\u200d|\ufe0f|\u20e3/gu;
/** A WhatsApp marker (`*`, `_`, `~`) around words: the words alone. */
const MARKER = /(^|[^\w])([*_~])([^\s*_~](?:[^*_~]*[^\s*_~])?)\2(?!\w)/g;

/** The host of a link, without a scheme, a login, a path or `www.`. */
function hostOf(link: string): string {
	const authority = link.replace(/^https?:\/\//i, "").split(/[/?#]/)[0];
	const host = HOST.exec(authority.slice(authority.lastIndexOf("@") + 1));
	return (
		(host?.[0] ?? "")
			// oxlint-disable-next-line eslint/no-restricted-properties -- a host is case-insensitive; lowercasing it compares hosts, it is not UI text
			.toLowerCase()
			.replace(/^www\./, "")
	);
}

const CLOSING = new Set(".,;:!?)");

/** A link's length without the punctuation that closes its sentence. */
function linkLength(link: string): number {
	let end = link.length;
	while (CLOSING.has(link.charAt(end - 1))) end -= 1;
	return end;
}

/** The host in place of a link, with the punctuation that closes its sentence. */
function linkText(link: string): string {
	return hostOf(link) + link.slice(linkLength(link));
}

/** A mention or an email address: the run holds an @ and more. */
function namesSomeone(run: string): boolean {
	return run.length > 1 && run.includes("@");
}

/** The run without its phone number; a date before the number stays. */
function withoutPhone(run: string): string {
	const date = DATE_START.exec(run)?.[0];
	if (date !== undefined)
		return (
			date + run.slice(date.length).replaceAll(DIGIT_RUN, withoutPhone)
		);
	const digits = run.replaceAll(/\D/g, "").length;
	return digits >= PHONE_DIGITS || /^(?:\+|\(?0)/.test(run) ? ELLIPSIS : run;
}

function cleanLine(line: string): string {
	return (
		line
			.replaceAll(LINK, linkText)
			.replaceAll(SPACED_RUN, (run) =>
				namesSomeone(run) ? ELLIPSIS : run
			)
			.replaceAll(DIGIT_RUN, withoutPhone)
			.replaceAll(EMOJI, "")
			// Twice, for a marker inside another one: `*_word_*`.
			.replaceAll(MARKER, "$1$3")
			.replaceAll(MARKER, "$1$3")
			.replaceAll(/\s+/g, " ")
			.trim()
			// The cut mark stays on the line of the last word.
			.replace(/ …$/, "\u00a0…")
	);
}

/** Where a text holds what the slide hides whole (a link, a mention, an email address or a phone number). A cut inside one would leave a piece the slide no longer recognises. */
export function hiddenSpans(text: string): [number, number][] {
	const links = [...text.matchAll(LINK)].map((match): [number, number] => [
		match.index,
		match.index + linkLength(match[0]),
	]);
	const others = [
		...[...text.matchAll(SPACED_RUN)].filter(([run]) => namesSomeone(run)),
		...[...text.matchAll(DIGIT_RUN)].filter(
			([run]) => withoutPhone(run) !== run
		),
	].map((match): [number, number] => [
		match.index,
		match.index + match[0].length,
	]);
	return [...links, ...others];
}

/** What the slide prints of a message: no emoji, no WhatsApp markers around words (`*a*`, `_a_`, `~a~`), a link as its host, a mention, email address or phone number as "…", blank lines closed up. */
export function slideText(text: string): string {
	return text
		.split("\n")
		.map((line) => cleanLine(line))
		.filter((line) => line !== "")
		.join("\n");
}

/** The title as the slide prints it: the same rules, on one line. */
export function slideTitle(title: string): string {
	return slideText(title).replaceAll("\n", " ");
}

/** Hosts of the links in the messages, without "www.", unique, at most 4. */
export function sharedLinks(texts: readonly string[]): string[] {
	const hosts = new Set<string>();
	for (const text of texts) {
		const links = text.match(LINK) ?? [];
		for (const link of links) {
			const host = hostOf(link);
			if (host !== "") hosts.add(host);
		}
	}
	return [...hosts].slice(0, LINKS_MAX);
}

type CharWidth = (character: string) => number;

/** Azeret Mono: every character is as wide as the next. */
function titleCharEm(): number {
	return TITLE_CHAR_EM;
}

/** Manrope, on the wide side, so a slide that fits here fits on the TV. */
function bubbleCharEm(character: string): number {
	if (character >= "\u2e80") return CJK_CHAR_EM;
	if (/[MW@%…]/.test(character)) return WIDEST_CHAR_EM;
	return /\p{Lu}/u.test(character) ? CAPITAL_CHAR_EM : BUBBLE_CHAR_EM;
}

/** Lines a paragraph takes when a line holds `lineEm`, wrapping greedily by words; a word longer than a line breaks. */
function wrapParagraph(
	paragraph: string,
	lineEm: number,
	widthOf: CharWidth
): number {
	const space = widthOf(" ");
	let lines = 1;
	let used = 0;
	for (const word of paragraph.split(" ")) {
		const width = Array.from(word).reduce(
			(total, character) => total + widthOf(character),
			0
		);
		const need = used === 0 ? width : used + space + width;
		if (need <= lineEm) {
			used = need;
			continue;
		}
		if (used > 0) lines += 1;
		const pieces = Math.ceil(width / lineEm);
		lines += pieces - 1;
		used = width - (pieces - 1) * lineEm;
	}
	return lines;
}

function linesOf(text: string, lineEm: number, widthOf: CharWidth): number {
	return text
		.split("\n")
		.reduce(
			(total, paragraph) =>
				total + wrapParagraph(paragraph, lineEm, widthOf),
			0
		);
}

function bubbleHeight(text: string, style: BubbleStyle): number {
	const width = BUBBLE_MAX_WIDTH - 2 * style.padX;
	const lines = linesOf(text, width / style.font, bubbleCharEm);
	return lines * style.font * BUBBLE_LINE_HEIGHT + 2 * style.padY;
}

/** Whether the talk fits the column at `size`: the kicker, the title, then the bubbles with their margins. */
function fits(
	size: SlideSize,
	title: string,
	texts: readonly string[]
): boolean {
	// The page clamps a longer title, so it never takes more.
	const titleLines = Math.min(
		TITLE_MAX_LINES,
		linesOf(title, TALK_WIDTH / TITLE_SIZE, titleCharEm)
	);
	const style = BUBBLE_STYLES[size];
	const bubbles = texts.reduce(
		(total, text) => total + bubbleHeight(text, style),
		0
	);
	const gaps = Math.max(0, texts.length - 1) * style.margin;
	const top =
		KICKER_HEIGHT +
		TITLE_MARGIN_TOP +
		titleLines * TITLE_LINE_PX +
		TITLE_MARGIN_BOTTOM;
	return top + bubbles + gaps <= TALK_HEIGHT;
}

/** "large" | "medium" | "small", the first that fits, or undefined: decided from character counts, since neither Convex nor the TV can measure. */
export function slideSize(
	content: Pick<OpinionSlideContent, "title" | "messages">
): SlideSize | undefined {
	const title = slideTitle(content.title);
	const texts = content.messages.map((message) => slideText(message.text));
	return SIZE_ORDER.find((size) => fits(size, title, texts));
}

/** One colour per speaker: the speaker number, else the sender's id, else the name. */
// dry-ignore -- the same run of ifs as describeExit in the check script, on unrelated values
function speakerKey(message: DraftSource): string {
	if (message.speaker !== undefined) return `speaker:${message.speaker}`;
	if (message.senderId !== undefined) return `id:${message.senderId}`;
	return `name:${message.senderName}`;
}

/** The colour of each message: a speaker keeps the colour of their first message. */
function coloursOf(messages: readonly DraftSource[]): string[] {
	const order = new Map<string, number>();
	return messages.map((message) => {
		const key = speakerKey(message);
		const seen = order.get(key);
		const index = seen ?? order.size;
		if (seen === undefined) order.set(key, index);
		return SPEAKER_COLOURS[index % SPEAKER_COLOURS.length];
	});
}

const CSS = [
	...RESET_CSS,
	".slide{display:flex;width:3840px;height:2160px;padding:200px;color:#e3dedb;font-family:Manrope,sans-serif;line-height:1.4}",
	".talk{flex:none;width:2440px;height:1760px;overflow:hidden}",
	KICKER_CSS,
	'.ttl{margin:32px 0 56px;font:500 104px/1.15 "Azeret Mono",monospace;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word}',
	".bub{width:-webkit-fit-content;width:fit-content;max-width:2200px;margin:0 0 32px;padding:32px 52px;border-radius:44px;font-size:56px;word-break:break-word;white-space:pre-line}",
	".bub.r{margin-left:auto}",
	".large .bub{font-size:72px;padding:36px 56px}",
	".small .bub{font-size:48px;padding:24px 44px;margin-bottom:24px}",
	".side{flex:none;width:800px;height:1760px;margin-left:200px;display:flex;flex-direction:column}",
	".side svg{display:block}",
	".wm svg{width:560px;height:100px}",
	".lh{margin-top:120px;font-size:64px;font-weight:600;color:#a8a29e}",
	".lk{margin-top:20px;font-size:64px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
	".join{margin-top:auto}",
	".join p{font-size:80px;font-weight:700;margin-bottom:40px}",
	...QR_CSS,
].join("");

function kickerLine(messages: readonly DraftSource[]): string {
	if (messages.length === 0) return "From the J floor chat";
	const newest = Math.max(...messages.map((message) => message.sentAt));
	const month = new Intl.DateTimeFormat(LOCALE, {
		month: "short",
		year: "numeric",
		timeZone: SITE_TIMEZONE,
	}).format(newest);
	return `From the J floor chat, ${month}`;
}

/** The opinion's slide page. Pure: the same content gives the same bytes. Every string is escaped here. */
export function opinionSlideHtml(content: OpinionSlideContent): string {
	const size = slideSize(content) ?? "small";
	const colours = coloursOf(content.messages);
	const first = content.messages.map((message) => speakerKey(message))[0];
	const bubbles = content.messages
		.map((message, index) => {
			const side = speakerKey(message) === first ? "" : " r";
			return `<p class="bub${side}" style="background:${colours[index]}">${escapeHtml(slideText(message.text))}</p>`;
		})
		.join("");
	const links = sharedLinks(content.messages.map((message) => message.text));
	const hosts = links
		.map((host) => `<p class="lk">${escapeHtml(host)}</p>`)
		.join("");
	const linksHtml =
		links.length === 0 ? "" : `<p class="lh">Links shared</p>${hosts}`;
	const join =
		content.inviteUrl === undefined
			? ""
			: `<div class="join"><p>Join the chat</p><div class="qr">${qrSvg(content.inviteUrl)}</div></div>`;
	return [
		"<!doctype html>",
		'<html lang="en">',
		'<head><meta charset="utf-8">',
		`<style>${fontFaces(content.fonts)}${CSS}</style>`,
		"</head>",
		`<body><main class="slide ${size}">`,
		'<div class="talk">',
		`<p class="kicker">${escapeHtml(kickerLine(content.messages))}</p>`,
		`<p class="ttl">${escapeHtml(slideTitle(content.title))}</p>`,
		bubbles,
		"</div>",
		'<div class="side">',
		`<div class="wm">${WORDMARK}</div>`,
		linksHtml,
		join,
		"</div>",
		"</main></body></html>",
		"",
	].join("\n");
}
