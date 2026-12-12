import { describe, expect, it } from "vitest";

import { LEGACY, expired } from "./registry.ts";

const TODAY = new Date().toISOString().slice(0, 10);

describe("legacy registry", () => {
	it("has no item past its date: remove it (see AGENTS.md)", () => {
		expect(expired(LEGACY, TODAY).map((item) => item.name)).toEqual([]);
	});

	it("flags an item whose date has passed", () => {
		const item = {
			name: "x",
			what: "",
			where: [],
			exit: { after: "2026-01-01", check: "" },
		};
		expect(expired([item], "2026-01-02")).toEqual([item]);
		expect(expired([item], "2026-01-01")).toEqual([]);
	});
});
