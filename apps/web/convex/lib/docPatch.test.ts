import { describe, expect, test } from "vitest";

import { definedFields, presentFields } from "./docPatch.ts";

describe("definedFields", () => {
	test("drops the keys whose value is undefined and keeps the rest", () => {
		const fields: {
			title?: string | undefined;
			count?: number | undefined;
		} = { title: "Kickoff", count: undefined };
		expect(definedFields(fields)).toEqual({ title: "Kickoff" });
		expect(Object.keys(definedFields(fields))).toEqual(["title"]);
	});

	test("keeps falsy values that are not undefined", () => {
		expect(
			definedFields({ count: 0, label: "", done: false, gone: null })
		).toEqual({ count: 0, label: "", done: false, gone: null });
	});

	test("returns a new object and leaves the input unchanged", () => {
		const fields: { title?: string | undefined } = { title: "a" };
		const copy = definedFields(fields);
		expect(copy).not.toBe(fields);
		fields.title = undefined;
		expect(copy).toEqual({ title: "a" });
	});
});

describe("presentFields", () => {
	test("drops the keys whose value is undefined or null and keeps the rest", () => {
		const fields: {
			title?: string | undefined;
			leaderId?: string | null | undefined;
			count?: number | undefined;
		} = { title: "Kickoff", leaderId: null, count: undefined };
		expect(presentFields(fields)).toEqual({ title: "Kickoff" });
		expect(Object.keys(presentFields(fields))).toEqual(["title"]);
	});

	test("keeps falsy values that are neither undefined nor null", () => {
		expect(presentFields({ count: 0, label: "", done: false })).toEqual({
			count: 0,
			label: "",
			done: false,
		});
	});
});
