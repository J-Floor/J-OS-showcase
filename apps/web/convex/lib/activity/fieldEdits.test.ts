import { describe, expect, it } from "vitest";

import { fieldChanges, fieldNames, updateDetails } from "./fieldEdits.ts";

describe("fieldChanges", () => {
	it("keeps values of allow-listed fields", () => {
		expect(
			fieldChanges(
				"perks",
				{ title: "A", terms: "x" },
				{ title: "B", terms: "x" }
			)
		).toEqual([
			{ type: "fieldEdit", field: "title", before: "A", after: "B" },
		]);
	});

	it("drops values of fields not on the list", () => {
		expect(
			fieldChanges("perks", { terms: "old" }, { terms: "new" })
		).toEqual([{ type: "fieldEdit", field: "terms" }]);
	});

	it("never keeps a Wi-Fi password", () => {
		expect(
			fieldChanges("wifiConfig", { password: "a" }, { password: "b" })
		).toEqual([{ type: "fieldEdit", field: "password" }]);
	});

	it("ignores unchanged fields", () => {
		expect(fieldChanges("perks", { title: "A" }, { title: "A" })).toEqual(
			[]
		);
	});

	it("keeps a field set from absent, with before as null", () => {
		expect(fieldChanges("perks", {}, { title: "B" })).toEqual([
			{ type: "fieldEdit", field: "title", before: null, after: "B" },
		]);
	});

	it("logs a removal (explicit undefined) as null after", () => {
		expect(
			fieldChanges("perks", { title: "A" }, { title: undefined })
		).toEqual([
			{ type: "fieldEdit", field: "title", before: "A", after: null },
		]);
	});

	it("compares only the keys the patch names", () => {
		expect(
			fieldChanges("perks", { title: "A", partner: "x" }, { title: "B" })
		).toEqual([
			{ type: "fieldEdit", field: "title", before: "A", after: "B" },
		]);
	});

	it("logs a non-scalar value on an allow-listed field with no values", () => {
		expect(
			fieldChanges("tasks", { title: ["a"] }, { title: ["b"] })
		).toEqual([{ type: "fieldEdit", field: "title" }]);
	});
});

describe("fieldChanges key order", () => {
	it("treats an object as unchanged when only its key order differs", () => {
		expect(
			fieldChanges(
				"tvConfig",
				{ transition: { kind: "fade", ms: 1 } },
				{ transition: { ms: 1, kind: "fade" } }
			)
		).toEqual([]);
	});
});

describe("updateDetails and fieldNames", () => {
	it("keeps one change's own values", () => {
		const changes = fieldChanges("perks", { title: "A" }, { title: "B" });
		expect(updateDetails(changes)).toEqual({
			type: "fieldEdit",
			field: "title",
			before: "A",
			after: "B",
		});
	});

	it("names only the fields when several change", () => {
		const changes = fieldChanges(
			"perks",
			{ title: "A", terms: "x" },
			{ title: "B", terms: "y" }
		);
		expect(updateDetails(changes)).toEqual({
			type: "fields",
			fields: ["title", "terms"],
		});
		expect(fieldNames(changes)).toEqual(["title", "terms"]);
	});
});
