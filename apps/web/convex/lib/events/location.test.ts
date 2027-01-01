import { ADDRESS } from "@j-os/address";
import { describe, expect, it } from "vitest";

import { NAME_MAX } from "../validate.ts";

import { checkLocation, normalizeLocation } from "./location.ts";

describe("normalizeLocation", () => {
	it("returns undefined for null, undefined, and whitespace-only values", () => {
		expect(normalizeLocation(undefined)).toBeUndefined();
		expect(normalizeLocation(null)).toBeUndefined();
		expect(normalizeLocation("")).toBeUndefined();
		expect(normalizeLocation("   \t\n  ")).toBeUndefined();
	});

	it("returns undefined for J floor spellings", () => {
		expect(normalizeLocation("J floor")).toBeUndefined();
		expect(normalizeLocation("j-floor")).toBeUndefined();
		expect(normalizeLocation("  J  Floor  ")).toBeUndefined();
		expect(normalizeLocation("JFLOOR")).toBeUndefined();
	});

	it("returns undefined for the space street address in all strasse spellings", () => {
		expect(normalizeLocation(ADDRESS.street)).toBeUndefined();
		expect(normalizeLocation("Josefstraße 206")).toBeUndefined();
		expect(normalizeLocation("Josefstr. 206")).toBeUndefined();
		expect(normalizeLocation("josefstr 206")).toBeUndefined();
		expect(
			normalizeLocation(
				`${ADDRESS.street}, ${ADDRESS.postalCode} ${ADDRESS.city}`
			)
		).toBeUndefined();
	});

	it("trims and preserves off-site and partner venues", () => {
		expect(normalizeLocation("  Impact Hub Zürich  ")).toBe(
			"Impact Hub Zürich"
		);
		expect(normalizeLocation("Bar next to J floor")).toBe(
			"Bar next to J floor"
		);
		expect(normalizeLocation("ETH Zurich, Rämistrasse 101")).toBe(
			"ETH Zurich, Rämistrasse 101"
		);
	});
});

describe("checkLocation", () => {
	it("accepts blank, J floor, and valid off-site venues", () => {
		expect(checkLocation(undefined)._unsafeUnwrap()).toBeUndefined();
		expect(checkLocation("J floor")._unsafeUnwrap()).toBeUndefined();
		expect(checkLocation("  Impact Hub Zürich  ")._unsafeUnwrap()).toBe(
			"Impact Hub Zürich"
		);
		expect(checkLocation("A".repeat(NAME_MAX))._unsafeUnwrap()).toBe(
			"A".repeat(NAME_MAX)
		);
	});

	it("refuses off-site venues longer than NAME_MAX", () => {
		const outcome = checkLocation("A".repeat(NAME_MAX + 1));
		expect(outcome.isErr()).toBe(true);
		expect(outcome._unsafeUnwrapErr()).toEqual({
			type: "FieldTooLong",
		});
	});
});
