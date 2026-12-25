import { describe, expect, it } from "vitest";

import { LANDING, landingSurface } from "./landing.ts";

describe("landing mark", () => {
	it("is the data-landing attribute", () => {
		expect(LANDING).toBe("data-landing");
	});

	it.each(["card", "control", "header", "table"] as const)(
		"marks a %s surface with its kind",
		(kind) => {
			expect(landingSurface(kind)).toEqual({ [LANDING]: kind });
		}
	);
});
