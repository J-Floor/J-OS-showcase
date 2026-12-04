import { describe, expect, it } from "vitest";

import { snapFirst } from "./snap.ts";

const text =
	"Join us Thursday 3 December at 18:30 for the demo night at J floor";

describe("snapFirst", () => {
	it("returns an exact substring unchanged", () => {
		expect(snapFirst(text, "the demo night")).toBe("the demo night");
	});

	it("returns the message's own words for a case-insensitive match", () => {
		expect(snapFirst(text, "Demo Night")).toBe("demo night");
	});

	it("returns undefined when nothing overlaps enough", () => {
		expect(snapFirst(text, "pizza party")).toBeUndefined();
	});

	it("returns undefined for a blank field or a field longer than the text", () => {
		expect(snapFirst(text, "   ")).toBeUndefined();
		expect(snapFirst("a b", "a b c d e f")).toBeUndefined();
	});

	it("returns an exact substring of the text, keeping newlines and double spaces", () => {
		const spaced = "Join us for the demo\n night  at J floor";
		const result = snapFirst(spaced, "The Demo Night at");
		expect(result).toBe("the demo\n night  at");
		expect(spaced).toContain(result);
	});

	it("counts overlap as a multiset", () => {
		expect(snapFirst("a b c", "a a a")).toBeUndefined();
	});

	it("returns the first field that snaps, skipping null and unmatched ones", () => {
		expect(snapFirst(text, null, "a garden party", "Demo Night")).toBe(
			"demo night"
		);
	});

	it("returns undefined when no field snaps", () => {
		expect(snapFirst(text, null, "")).toBeUndefined();
	});
});
