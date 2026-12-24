import { describe, expect, it } from "vitest";

import { streetPattern } from "./place.ts";

function matches(street: string, text: string): boolean {
	return new RegExp(streetPattern(street), "giu").test(text);
}

describe("streetPattern", () => {
	it.each([
		// A name ending in strasse matches each spelling of the ending.
		["Hauptstrasse 12", "Hauptstrasse 12", true],
		["Hauptstrasse 12", "Hauptstraße 12", true],
		["Hauptstrasse 12", "Hauptstr. 12", true],
		["Hauptstrasse 12", "Hauptstr 12", true],
		["Hauptstrasse 12", "HAUPTSTRASSE 12", true],
		["Hauptstrasse 12", "an der Hauptstrasse 12, Zürich", true],
		// Any whitespace may separate the words and the number.
		["Hauptstrasse 12", "Hauptstrasse  12", true],
		["Hauptstrasse 12", "Hauptstrasse\u00a012", true],
		["Hauptstrasse 12", "Hauptstrasse\t12", true],
		// The house number keeps its letter suffix and does not match a longer or shorter number.
		["Hauptstrasse 12", "Hauptstrasse 12a", true],
		["Hauptstrasse 12", "Hauptstrasse 120", false],
		["Hauptstrasse 12", "Hauptstrasse 12ab", false],
		["Hauptstrasse 12", "Hauptstrasse 1", false],
		["Hauptstrasse 12", "Hauptstrasse 2", false],
		// Other names match as written, with no invented endings.
		["Limmatquai 4", "Limmatquai 4", true],
		["Limmatquai 4", "limmatquai 4", true],
		["Limmatquai 4", "Limmatquai 4a", true],
		["Limmatquai 4", "Limmatquai 40", false],
		["Limmatquai 4", "Limmatstrasse 4", false],
		["Limmatquai 4", "Limmatstr. 4", false],
		// The number follows the last space: the name can have several words.
		["Neue Hard 12", "Neue Hard 12", true],
		["Neue Hard 12", "Neue  Hard 12", true],
		["Neue Hard 12", "Neue\u00a0Hard 12", true],
		["Neue Hard 12", "Neue Hard 1", false],
		["Neue Hard 12", "Hard 12", false],
		// A name starting with a non-ASCII letter matches whole.
		["Ämtlerstrasse 4", "Ämtlerstrasse 4", true],
		["Ämtlerstrasse 4", "Ämtlerstraße 4", true],
		["Ämtlerstrasse 4", "ämtlerstrasse 4", true],
		["Ämtlerstrasse 4", "Weg zur Ämtlerstrasse 4", true],
		["Ämtlerstrasse 4", "ÜÄmtlerstrasse 4", false],
		["Ämtlerstrasse 4", "Ämtlerstrasse 4ü", false],
		["Ämtlerstrasse 4", "Ämtlerstrasse 40", false],
	])("for %j, %j is %s", (street, text, expected) => {
		expect(matches(street, text)).toBe(expected);
	});

	it("keeps the house number as the last word of the street", () => {
		expect(streetPattern("Neue Hard 12")).toContain("Neue\\s+Hard");
		expect(matches("Neue Hard 12", "Neue Hard 12")).toBe(true);
	});

	it("works with search and replaceAll on a global regex", () => {
		const pattern = new RegExp(streetPattern("Limmatquai 4"), "giu");
		expect(
			"Kommen Sie an den Limmatquai 4".search(pattern)
		).toBeGreaterThan(-1);
		expect("Limmatquai 4 und limmatquai 4".replaceAll(pattern, "#")).toBe(
			"# und #"
		);
	});

	it("refuses a street without a house number", () => {
		expect(() => streetPattern("Hauptstrasse")).toThrow();
	});
});
