import { describe, expect, test } from "bun:test";

import { didRun, segmentAt, segmentsOf } from "./coverage.ts";

describe("a source map", () => {
	const code = "const a = 1;\nrun(a);";

	test("gives each mapped offset its place in the source", () => {
		// Column 0 maps to line 1; then line 3, column 2 on the second line.
		expect(segmentsOf("AAAA,MAAM;AAEN", code)).toEqual([
			{ offset: 0, line: 1, column: 1 },
			{ offset: 6, line: 1, column: 7 },
			{ offset: 13, line: 3, column: 1 },
		]);
	});

	test("skips a part without a place", () => {
		expect(segmentsOf("A,CAAA", code)).toEqual([
			{ offset: 1, line: 1, column: 1 },
		]);
	});
});

test("a place belongs to the last segment before it on its line", () => {
	const segments = [
		{ offset: 0, line: 2, column: 3 },
		{ offset: 9, line: 2, column: 12 },
		{ offset: 20, line: 4, column: 1 },
	];
	expect(segmentAt(segments, { line: 2, column: 11 })?.offset).toBe(0);
	expect(segmentAt(segments, { line: 2, column: 12 })?.offset).toBe(9);
	expect(segmentAt(segments, { line: 2, column: 1 })?.offset).toBe(0);
	expect(segmentAt(segments, { line: 3, column: 1 })).toBeUndefined();
});

test("the smallest range around an offset tells whether it ran", () => {
	const script = {
		functions: [
			{ ranges: [{ startOffset: 0, endOffset: 100, count: 1 }] },
			{
				ranges: [
					{ startOffset: 10, endOffset: 50, count: 2 },
					{ startOffset: 20, endOffset: 30, count: 0 },
				],
			},
		],
	};
	expect([5, 15, 25, 100].map((offset) => didRun(script, offset))).toEqual([
		true,
		true,
		false,
		false,
	]);
});
