import { describe, expect, it } from "vitest";

import { countryName } from "./countryName.ts";

describe("countryName", () => {
	it("names an ISO region code", () => {
		expect(countryName("CH")).toBe("Switzerland");
	});
	it("returns anything that is not a region unchanged", () => {
		expect(countryName("Unknown")).toBe("Unknown");
	});
});
