import { describe, expect, test } from "vitest";

import { compareCountries } from "./countryCheck.ts";

describe("compareCountries", () => {
	test.each([
		["FR", "FR", true, "same"],
		["FR", "DE", true, "different"],
		["FR", null, true, "unknown"],
		["FR", undefined, true, "unknown"],
		[null, "DE", true, "machineUnknown"],
		[null, "DE", false, "unknown"],
		[null, null, true, "unknown"],
		[null, undefined, false, "unknown"],
	] as const)(
		"machine %s, viewer %s, lookup answered %s: %s",
		(machine, viewer, hasLookupAnswered, expected) => {
			expect(compareCountries(machine, viewer, hasLookupAnswered)).toBe(
				expected
			);
		}
	);
});
