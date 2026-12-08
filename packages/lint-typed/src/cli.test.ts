import { describe, expect, test } from "bun:test";

import { err, ok } from "neverthrow";

import { parseArguments } from "./cli.ts";

describe("parseArguments", () => {
	test("reads the text format and paths by default", () => {
		expect(parseArguments(["apps/tv/src"])).toEqual(
			ok({ format: "text", paths: ["apps/tv/src"] })
		);
	});

	test("reads --format json before the paths", () => {
		expect(
			parseArguments(["--format", "json", "apps/tv/src/a.ts"])
		).toEqual(ok({ format: "json", paths: ["apps/tv/src/a.ts"] }));
	});

	test("fails on a format it does not know, so a typo cannot print text", () => {
		expect(parseArguments(["--format", "xml"]).isErr()).toBe(true);
		expect(parseArguments(["--format", "xml"])).toEqual(
			err(new Error("--format must be text or json"))
		);
	});
});
