import { describe, expect, test } from "bun:test";

import { lineColumnLocator } from "./position.ts";

const encoder = new TextEncoder();

/** The byte offset where `marker` starts in `text`. */
function byteOffsetOf(text: string, marker: string): number {
	const index = text.indexOf(marker);
	return encoder.encode(text.slice(0, index)).length;
}

describe("lineColumnLocator", () => {
	test("maps an ASCII offset to a 1-based line and column", () => {
		const text = "const a = 1;\nconst b = 2;\n";
		const offset = byteOffsetOf(text, "b = 2");

		expect(lineColumnLocator(text)(offset)).toEqual({
			line: 2,
			column: 7,
		});
	});

	test("starts at line 1, column 1", () => {
		expect(lineColumnLocator("abc")(0)).toEqual({
			line: 1,
			column: 1,
		});
	});

	test("counts a two-byte character before the offset as one column", () => {
		const text = "café = x";
		const offset = byteOffsetOf(text, "x");

		expect(offset).toBe(8);
		expect(lineColumnLocator(text)(offset)).toEqual({
			line: 1,
			column: 8,
		});
	});

	test("counts an emoji (four bytes, two UTF-16 units) as two columns", () => {
		const text = "🚀 call()";
		const offset = byteOffsetOf(text, "call");

		expect(offset).toBe(5);
		expect(lineColumnLocator(text)(offset)).toEqual({
			line: 1,
			column: 4,
		});
	});

	test("counts lines after multibyte text on earlier lines", () => {
		const text = "// é🚀\nlet value = 3;\n";
		const offset = byteOffsetOf(text, "value");

		expect(lineColumnLocator(text)(offset)).toEqual({
			line: 2,
			column: 5,
		});
	});

	test("treats CRLF as one line break", () => {
		const text = "a\r\nbc";
		const offset = byteOffsetOf(text, "c");

		expect(lineColumnLocator(text)(offset)).toEqual({
			line: 2,
			column: 2,
		});
	});

	test("reuses one locator for many offsets in the same file", () => {
		const text = "é\nfoo\nbar";
		const locate = lineColumnLocator(text);

		expect(locate(byteOffsetOf(text, "foo"))).toEqual({
			line: 2,
			column: 1,
		});
		expect(locate(byteOffsetOf(text, "bar"))).toEqual({
			line: 3,
			column: 1,
		});
	});
});
