import type { VirtualItem } from "@tanstack/solid-virtual";
import { expect, test } from "vitest";

import { inRange } from "./windowVirtualizer.ts";

function virtualItem(index: number): VirtualItem {
	return {
		index,
		start: index * 49,
		end: (index + 1) * 49,
		key: index,
		size: 49,
		lane: 0,
	};
}

test("inRange keeps only items still inside the list", () => {
	const frozen = [virtualItem(2), virtualItem(3), virtualItem(4)];
	expect(inRange(frozen, 3).map((item) => item.index)).toEqual([2]);
});

test("inRange drops everything when the list shrank below the window", () => {
	const frozen = [virtualItem(10), virtualItem(11)];
	expect(inRange(frozen, 5)).toEqual([]);
});
