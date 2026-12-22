import { describe, expect, it } from "vitest";

import { canApproveEvent } from "./suggestionFields.ts";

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
