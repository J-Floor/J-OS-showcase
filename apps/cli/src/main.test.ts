import { describe, expect, it } from "vitest";

import { signInWordOf } from "./main.ts";

describe("sign-in verb routing", () => {
	it.each([
		[["logout"], "logout"],
		[["login"], "login"],
		[["--deployment", "staging", "logout"], "logout"],
		[["--deployment=staging", "login"], "login"],
		[["--deployment", "staging", "people", "me"], "people"],
		[["people", "me"], "people"],
	])("reads the verb word of %j as %s", (argv, word) => {
		expect(signInWordOf(argv)).toBe(word);
	});
});
