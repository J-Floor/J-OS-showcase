import { describe, expect, it } from "vitest";

import { canApproveEvent, quoteIsVerbatim } from "./suggestionFields.ts";

describe("quoteIsVerbatim", () => {
	const cited = [
		{
			text: "We just closed our seed round! Ask: intros to logistics founders",
		},
	];
	it("accepts an exact substring", () => {
		expect(quoteIsVerbatim("closed our seed round", cited)).toBe(true);
	});
	it("rejects an edited quote", () => {
		expect(quoteIsVerbatim("closed a seed round", cited)).toBe(false);
	});
	it("accepts empty text (nothing to check)", () => {
		expect(quoteIsVerbatim("", cited)).toBe(true);
	});
	it("rejects text when nothing is cited", () => {
		expect(quoteIsVerbatim("closed", [])).toBe(false);
	});
});

describe("canApproveEvent", () => {
	const startsAtLocal = "2026-12-03T18:30:00+01:00[Europe/Zurich]";
	const endsAtLocal = "2026-12-03T20:30:00+01:00[Europe/Zurich]";
	it("needs a name and both times", () => {
		expect(
			canApproveEvent({ name: "Demo", startsAtLocal, endsAtLocal })
		).toBe(true);
		expect(canApproveEvent({ name: "Demo" })).toBe(false);
		expect(canApproveEvent({ name: "Demo", startsAtLocal })).toBe(false);
		expect(canApproveEvent({ name: "Demo", endsAtLocal })).toBe(false);
		expect(
			canApproveEvent({ name: " ", startsAtLocal: "x", endsAtLocal: "y" })
		).toBe(false);
	});
});
