/**
 * Line and column positions for the two offset kinds the runner meets: the UTF-8
 * byte offsets tsrs-lint reports, and the UTF-16 indexes oxc-parser reports for
 * comments. Both give the 1-based line and column ESLint and editors show, with
 * the column counted in UTF-16 code units.
 */

export type LineColumn = { line: number; column: number };

const encoder = new TextEncoder();
const FIRST_LINE = 1;
const FIRST_COLUMN = 1;

const ONE_BYTE = 1;
const TWO_BYTES = 2;
const THREE_BYTES = 3;
const FOUR_BYTES = 4;
const ASCII_END = 0x80;
const TWO_BYTE_END = 0x800;
const THREE_BYTE_END = 0x10000;

/** Whether a line starts right after this character: LF, U+2028, U+2029, or a CR
 *  not followed by LF (a CRLF pair breaks after its LF). */
function startsLine(character: string, text: string, next: number): boolean {
	const isFeed = ["\n", "\u2028", "\u2029"].includes(character);
	return isFeed || (character === "\r" && text[next] !== "\n");
}

/** The UTF-8 byte length of one code point. */
function utf8Length(codePoint: number): number {
	if (codePoint < ASCII_END) return ONE_BYTE;
	if (codePoint < TWO_BYTE_END) return TWO_BYTES;
	if (codePoint < THREE_BYTE_END) return THREE_BYTES;
	return FOUR_BYTES;
}

/** The 1-based line and column of a UTF-16 index, given where lines start. */
function locate(lineStarts: number[], position: number): LineColumn {
	let low = 0;
	let high = lineStarts.length - 1;
	while (low < high) {
		const middle = Math.ceil((low + high) / 2);
		if ((lineStarts[middle] ?? 0) <= position) low = middle;
		else high = middle - 1;
	}
	return {
		line: low + FIRST_LINE,
		column: position - (lineStarts[low] ?? 0) + FIRST_COLUMN,
	};
}

/** The UTF-16 index where each line of `text` starts, the first line at 0. */
function lineStartsOf(text: string): number[] {
	const starts = [0];
	for (let index = 0; index < text.length; index += 1) {
		if (startsLine(text.charAt(index), text, index + 1))
			starts.push(index + 1);
	}
	return starts;
}

/**
 * A reusable converter for one file's text, from a UTF-8 byte offset to a line
 * and column. It maps each byte to the UTF-16 index of the character holding
 * it. Build it once per file, then call it for every diagnostic.
 */
export function lineColumnLocator(
	text: string
): (byteOffset: number) => LineColumn {
	const byteLength = encoder.encode(text).length;
	// Byte offset -> UTF-16 index of the character containing that byte.
	const indexAtByte = new Uint32Array(byteLength + 1);
	const lineStarts: number[] = [0];
	let byte = 0;
	let index = 0;
	for (const character of text) {
		const codePoint = character.codePointAt(0) ?? 0;
		const width = utf8Length(codePoint);
		indexAtByte.fill(index, byte, byte + width);
		byte += width;
		index += character.length;
		if (startsLine(character, text, index)) lineStarts.push(index);
	}
	indexAtByte[byteLength] = index;

	return (byteOffset: number): LineColumn => {
		const clamped = Math.min(Math.max(byteOffset, 0), byteLength);
		return locate(lineStarts, indexAtByte[clamped] ?? 0);
	};
}

/** A reusable converter from a UTF-16 index in `text` to a line and column. */
export function lineColumnAt(text: string): (index: number) => LineColumn {
	const lineStarts = lineStartsOf(text);
	return (index: number): LineColumn => locate(lineStarts, index);
}
