import { describe, expect, it } from "vitest";

import { isCountryCode } from "./cliLoginPaths.ts";

describe("isCountryCode", () => {
	it.each(["FR", "DE", "CH", "US", "AU", "JP", "XK"])(
		"accepts the country %s",
		(code) => {
			expect(isCountryCode(code)).toBe(true);
		}
	);

	it.each([
		["EU", "a regional bloc RIPE uses"],
		["AP", "the Asia-Pacific block"],
		["XX", "the code Cloudflare sends when it does not know"],
		["XA", "user-assigned, X range"],
		["XZ", "user-assigned, X range, last"],
		["ZZ", "reserved"],
		["AA", "user-assigned, A range"],
		["QM", "user-assigned, Q range, first"],
		["QZ", "user-assigned, Q range, last"],
	])("refuses %s (%s)", (code) => {
		expect(isCountryCode(code)).toBe(false);
	});

	it.each(["fr", "F", "FRA", "F1", "", " FR", "FR "])(
		"refuses the malformed %j",
		(text) => {
			expect(isCountryCode(text)).toBe(false);
		}
	);
});
