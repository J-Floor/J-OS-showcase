import { describe, expect, it } from "vitest";

import { enumLabelsOf } from "./enumLabels.ts";

describe("enumLabelsOf", () => {
	it("gives the labels the web already shows for an enum, matched by its exact values", () => {
		expect(enumLabelsOf(["backlog", "in_progress", "done"])).toEqual({
			backlog: "Backlog",
			in_progress: "In progress",
			done: "Done",
		});
		expect(enumLabelsOf(["done", "in_progress", "backlog"])).toBeDefined();
	});

	it("gives the labels of a numeric enum by its values as strings", () => {
		expect(enumLabelsOf(["7", "30", "90"])?.["30"]).toBe("Last 30 days");
	});

	it("gives no labels for a set of values no enum has", () => {
		expect(enumLabelsOf(["backlog", "in_progress"])).toBeUndefined();
	});
});
