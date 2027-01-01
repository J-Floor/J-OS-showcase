import { describe, expect, it } from "vitest";

import { TEXT_MAX } from "./constants.ts";
import { parseSinceParameter, redactExcerpt } from "./feedback.ts";

describe("redactExcerpt", () => {
	it("redacts email addresses and phone numbers while preserving dates and text", () => {
		const excerpt = redactExcerpt([
			{
				text: "Reach me at founder@example.com or +1 555 0123 on 2027-01-07.",
			},
			{ text: "Also try +1 (555) 0142 or +1-555-0199!" },
		]);
		expect(excerpt).not.toContain("founder@example.com");
		expect(excerpt).not.toContain("555 0123");
		expect(excerpt).not.toContain("555) 0142");
		expect(excerpt).not.toContain("555-0199");
		expect(excerpt).toContain("2027-01-07");
		expect(excerpt).toContain("[redacted]");
	});

	it("caps excerpt length at TEXT_MAX", () => {
		const long = "word ".repeat(TEXT_MAX);
		expect(redactExcerpt([{ text: long }]).length).toBeLessThanOrEqual(
			TEXT_MAX
		);
	});
});

describe("parseSinceParameter", () => {
	it("parses valid positive timestamps and falls back to 0 for missing, negative, or non-numeric values", () => {
		expect(
			parseSinceParameter(
				new URL("https://example.com/chat/feedback?since=1700000000000")
			)
		).toBe(1_700_000_000_000);
		expect(
			parseSinceParameter(new URL("https://example.com/chat/feedback"))
		).toBe(0);
		expect(
			parseSinceParameter(
				new URL("https://example.com/chat/feedback?since=-5")
			)
		).toBe(0);
		expect(
			parseSinceParameter(
				new URL("https://example.com/chat/feedback?since=abc")
			)
		).toBe(0);
	});
});
