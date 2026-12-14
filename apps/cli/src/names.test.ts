import { describe, expect, it } from "vitest";

import { fixtureManifest } from "./fixtures/manifest.fixture.ts";
import { cliCommand, commandId, findCommand, levenshtein, suggestions, verbOf } from "./names.ts";

describe("names", () => {
	it("maps ids to the CLI form and back", () => {
		expect(commandId("perks", "decide")).toBe("perks.decide");
		expect(cliCommand("perks.decide")).toBe("jfloor perks decide");
		expect(verbOf("perks.decide")).toBe("decide");
	});

	it("counts edits between two words", () => {
		expect(levenshtein("perks", "perks")).toBe(0);
		expect(levenshtein("pers", "perks")).toBe(1);
		expect(levenshtein("", "abc")).toBe(3);
	});

	it("suggests only words within two edits, closest first", () => {
		expect(suggestions("pers", ["people", "perks", "events"])).toEqual(["perks"]);
		expect(suggestions("zzzz", ["people", "perks"])).toEqual([]);
	});
});

describe("findCommand", () => {
	it("finds a command by module and verb, and nothing for an unknown verb", () => {
		expect(findCommand(fixtureManifest, "perks", "decide")?.command).toBe("perks.decide");
		expect(findCommand(fixtureManifest, "perks", "decde")).toBeUndefined();
	});

	it("suggests the close verb for an unknown one, through the same lookup as the run path", () => {
		const verbs = fixtureManifest.commands
			.filter((entry) => entry.module === "perks")
			.map((entry) => verbOf(entry.command));
		expect(suggestions("decde", verbs)).toEqual(["decide"]);
	});
});

