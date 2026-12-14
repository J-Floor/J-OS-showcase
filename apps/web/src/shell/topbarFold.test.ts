import { describe, expect, it } from "vitest";

import { foldsActions } from "./topbarFold.ts";

describe("foldsActions", () => {
	it.each([
		[
			"wide desktop bar",
			{ bar: 1100, heading: 180, search: 320, actions: 220, gap: 8 },
			false,
		],
		[
			"phone, member, short heading",
			{ bar: 358, heading: 70, search: 32, actions: 112, gap: 8 },
			false,
		],
		[
			"phone, board, long heading",
			{ bar: 358, heading: 183, search: 32, actions: 184, gap: 8 },
			true,
		],
		[
			"exactly fits",
			{ bar: 300, heading: 100, search: 32, actions: 152, gap: 8 },
			false,
		],
		[
			"one pixel short",
			{ bar: 299, heading: 100, search: 32, actions: 152, gap: 8 },
			true,
		],
		[
			"field shown, mid-width bar, actions fit",
			{ bar: 700, heading: 183, search: 0, actions: 224, gap: 8 },
			false,
		],
		[
			"field shown, mid-width bar, actions do not fit",
			{ bar: 400, heading: 183, search: 0, actions: 224, gap: 8 },
			true,
		],
	] as const)("%s", (_name, sizes, folds) => {
		expect(foldsActions(sizes)).toBe(folds);
	});
});
