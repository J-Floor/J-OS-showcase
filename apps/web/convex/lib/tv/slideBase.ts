import qrcode from "qrcode-generator";

import { escapeHtml } from "../../emails/escape.ts";

// The parts of a TV slide page that the event, opinion and congrats slides
// share: the J floor wordmark, the sign-up or invite QR, the page reset, the
// kicker, the font faces and the text width estimate. Imports nothing heavy:
// no font bytes, no server modules, so the review sheet can render the same
// pages.

/** The J floor wordmark (apps/landing-page/public/assets/logos/j-floor-wordmark.svg), light ink for black. */
export const WORDMARK =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 129 23" role="img" aria-label="J floor"><path fill="#E3DEDB" d="M17 15.948C17 20.528 14.337 23 9.01 23H0v-3.46h9.047c2.189 0 3.356-1.285 3.356-3.361V3.46H3.101V0H17zM81.362 5.312c5.284 0 8.49 3.348 8.49 8.844 0 5.466-3.206 8.844-8.49 8.844-5.314 0-8.52-3.378-8.52-8.844 0-5.496 3.206-8.843 8.52-8.844m19.865 0c5.283 0 8.49 3.348 8.49 8.844 0 5.466-3.207 8.844-8.49 8.844-5.315 0-8.522-3.378-8.522-8.844 0-5.496 3.207-8.844 8.522-8.844M49.728 2.98h-3.847c-1.71 0-3.055.43-3.055 2.487V7.37h4.887v2.979h-4.887v9.304h6.567v2.979H34v-2.979h5.192V10.35h-3.757V7.37h3.757V5.527C39.192 2.303 41.238 0 44.628 0h5.1zm13.603 16.674h6.017v2.979H53.71v-2.979h5.955V2.98H55.91V0h7.421v19.653Zm59.774-14.34c3.452 0 5.895 2.119 5.895 5.926v2.118h-3.635V11.24c0-1.689-1.038-2.825-2.901-2.825-1.924 0-3.573 1.136-4.825 3.654v10.564h-3.635V5.68h3.451l.153 2.61c1.344-1.965 3.207-2.978 5.497-2.979Zm-41.743 3.01c-3.023 0-4.855 2.18-4.855 5.833 0 3.624 1.832 5.834 4.855 5.834 2.993 0 4.827-2.21 4.827-5.834 0-3.654-1.834-5.834-4.827-5.834Zm19.865 0c-3.024 0-4.857 2.179-4.857 5.833 0 3.624 1.833 5.834 4.857 5.834 2.992 0 4.825-2.21 4.825-5.834 0-3.654-1.833-5.834-4.825-5.834Z"/></svg>';

/** The QR's quiet zone, in modules (the standard asks for 4). */
const QR_QUIET_MODULES = 4;

/** The shared page reset: a 3840x2160 black page, the body in light ink. */
export const RESET_CSS = [
	"*{box-sizing:border-box;margin:0;padding:0}",
	"html,body{width:3840px;height:2160px;overflow:hidden;background:#000}",
	'body{color:#e3dedb;font-family:"Manrope",sans-serif;-webkit-font-smoothing:antialiased}',
];

/** The kicker line above the slide's text. */
export const KICKER_CSS =
	".kicker{font-size:64px;font-weight:600;line-height:1.5;color:#a8a29e}";

/** The QR's white box and its SVG, filling it. */
export const QR_CSS = [
	".qr{flex:none;width:760px;height:760px;background:#fff}",
	".qr svg{display:block;width:100%;height:100%;shape-rendering:crispEdges}",
];

/** The text width estimate: the slides cannot measure text, so Convex counts characters, and the estimate runs wide so a slide that fits here fits on the TV. */
const TITLE_CHAR_EM = 0.62;
const BUBBLE_CHAR_EM = 0.56;
const CAPITAL_CHAR_EM = 0.76;
const WIDEST_CHAR_EM = 1;
const CJK_CHAR_EM = 1.05;

/** The width of one character, in em of the font it is set in. */
export type CharWidth = (character: string) => number;

/** Azeret Mono: every character is as wide as the next. */
export function titleCharEm(): number {
	return TITLE_CHAR_EM;
}

/** Manrope, on the wide side, so a slide that fits here fits on the TV. */
export function bubbleCharEm(character: string): number {
	if (character >= "\u2e80") return CJK_CHAR_EM;
	if (/[MW@%…]/.test(character)) return WIDEST_CHAR_EM;
	return /\p{Lu}/u.test(character) ? CAPITAL_CHAR_EM : BUBBLE_CHAR_EM;
}

/** Lines a paragraph takes when a line holds `lineEm`, wrapping greedily by words; a word longer than a line breaks. */
export function wrapParagraph(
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

export function linesOf(
	text: string,
	lineEm: number,
	widthOf: CharWidth
): number {
	return text
		.split("\n")
		.reduce(
			(total, paragraph) =>
				total + wrapParagraph(paragraph, lineEm, widthOf),
			0
		);
}

export type FontFace = { family: string; weights: string; url: string };

/** `@font-face` rules for the fonts the page uses, each file in its own url. */
export function fontFaces(fonts: readonly FontFace[]): string {
	return fonts
		.map(
			(font) =>
				`@font-face{font-family:"${font.family}";font-style:normal;font-weight:${font.weights};src:url("${escapeHtml(font.url)}") format("woff2")}`
		)
		.join("");
}

/** The QR as SVG markup: the generator writes only its own shapes, never the payload. */
export function qrSvg(payload: string): string {
	const code = qrcode(0, "M");
	code.addData(payload);
	code.make();
	return code.createSvgTag({
		cellSize: 1,
		margin: QR_QUIET_MODULES,
		scalable: true,
	});
}
