import { describe, expect, it } from "vitest";

import { errorMessage, errorName } from "./caught.ts";

describe("errorMessage", () => {
	it("reads an Error's message and stringifies anything else", () => {
		expect(errorMessage(new Error("boom"))).toBe("boom");
		expect(errorMessage("plain")).toBe("plain");
		expect(errorMessage(42)).toBe("42");
	});
});

describe("errorName", () => {
	it("reads an Error's name and nothing of anything else", () => {
		expect(errorName(new TypeError("https://example.com/secret"))).toBe(
			"TypeError"
		);
		expect(errorName("https://example.com/secret")).toBe("unknown");
	});
});
