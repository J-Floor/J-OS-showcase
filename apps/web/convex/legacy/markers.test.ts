import { describe, expect, it } from "vitest";

import { findBlocks, removeBlocks } from "./markers.ts";

function text(lines: string[]): string {
	return lines.join("\n");
}

describe("findBlocks", () => {
	it("reads a block with a replacement and keeps its indentation", () => {
		const result = findBlocks([
			"\tconst a = 1;",
			"\t// legacy:start x",
			"\t// legacy:replace const b = 2;",
			"\tconst a2 = 1;",
			"\t// legacy:end x",
			"\tconst c = 3;",
		]);
		expect(result._unsafeUnwrap()).toEqual([
			{ name: "x", start: 2, end: 5, replacement: ["\tconst b = 2;"] },
		]);
	});

	it("reads a block without a replacement", () => {
		const result = findBlocks([
			"// legacy:start x",
			"a",
			"// legacy:end x",
		]);
		expect(result._unsafeUnwrap()).toEqual([
			{ name: "x", start: 1, end: 3, replacement: [] },
		]);
	});

	it("reads two blocks of the same name", () => {
		const result = findBlocks([
			"// legacy:start x",
			"// legacy:end x",
			"// legacy:start x",
			"// legacy:end x",
		]);
		expect(result._unsafeUnwrap().map((block) => block.start)).toEqual([
			1, 3,
		]);
	});

	it.each([
		{
			label: "a start inside a block",
			lines: [
				"// legacy:start x",
				"// legacy:start y",
				"// legacy:end y",
			],
			line: 2,
		},
		{
			label: "an end with no start",
			lines: ["a", "// legacy:end x"],
			line: 2,
		},
		{
			label: "an end whose name differs from its start",
			lines: ["// legacy:start x", "// legacy:end y"],
			line: 2,
		},
		{
			label: "a start with no end",
			lines: ["a", "// legacy:start x", "b"],
			line: 2,
		},
		{
			label: "a replace outside a block",
			lines: ["a", "// legacy:replace b"],
			line: 2,
		},
	])("fails on $label, at its line", ({ lines, line }) => {
		const error = findBlocks(lines)._unsafeUnwrapErr();
		expect(error.line).toBe(line);
		expect(error.message).not.toBe("");
	});
});

describe("removeBlocks", () => {
	it("replaces a block with its replacement lines", () => {
		const out = removeBlocks(
			text([
				"\tconst a = 1;",
				"\t// legacy:start x",
				"\t// legacy:replace const b = 2;",
				"\tconst a2 = 1;",
				"\t// legacy:end x",
				"\tconst c = 3;",
			]),
			"x"
		);
		expect(out._unsafeUnwrap()).toBe(
			text(["\tconst a = 1;", "\tconst b = 2;", "\tconst c = 3;"])
		);
	});

	it("drops a block without a replacement", () => {
		const out = removeBlocks(
			text(["a", "// legacy:start x", "b", "// legacy:end x", "c"]),
			"x"
		);
		expect(out._unsafeUnwrap()).toBe(text(["a", "c"]));
	});

	it("removes every block of the name and leaves other names alone", () => {
		const out = removeBlocks(
			text([
				"// legacy:start x",
				"a",
				"// legacy:end x",
				"// legacy:start y",
				"b",
				"// legacy:end y",
				"// legacy:start x",
				"c",
				"// legacy:end x",
			]),
			"x"
		);
		expect(out._unsafeUnwrap()).toBe(
			text(["// legacy:start y", "b", "// legacy:end y"])
		);
	});

	it("keeps CRLF line endings, in the file and in the replacement", () => {
		const out = removeBlocks(
			"a\r\n// legacy:start x\r\n// legacy:replace b\r\n// legacy:end x\r\nc",
			"x"
		);
		expect(out._unsafeUnwrap()).toBe("a\r\nb\r\nc");
	});

	it("returns the marker error for a broken file", () => {
		const out = removeBlocks(text(["// legacy:start x"]), "x");
		expect(out._unsafeUnwrapErr().line).toBe(1);
	});
});
