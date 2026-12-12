import { describe, expect, it } from "vitest";

import { subjectOf } from "./entry.ts";

describe("subjectOf", () => {
	it("splits a table key into its table and id", () => {
		expect(subjectOf("events:abc")).toEqual({ table: "events", id: "abc" });
	});

	it("is null for a people key, an unknown table, and an empty id", () => {
		expect(subjectOf("people:abc")).toBeNull();
		expect(subjectOf("nope:abc")).toBeNull();
		expect(subjectOf("events:")).toBeNull();
	});
});
