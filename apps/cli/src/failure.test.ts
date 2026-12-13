import { describe, expect, it } from "vitest";

import { CliError } from "./cliError.ts";
import { failureNext, quoteWord } from "./failure.ts";

describe("quoteWord", () => {
	it("leaves a plain word bare and quotes one a shell would split", () => {
		expect(quoteWord("--limit")).toBe("--limit");
		expect(quoteWord("2")).toBe("2");
		expect(quoteWord("a b")).toBe("'a b'");
		expect(quoteWord("it's")).toBe("'it'\\''s'");
		expect(quoteWord("")).toBe("''");
	});
});

describe("failureNext", () => {
	it("names the sign-in for exit 2 and the pull for exit 4", () => {
		expect(failureNext(new CliError("x", 2))).toEqual(["jfloor login"]);
		expect(failureNext(new CliError("x", 4))).toEqual(["git pull"]);
	});

	it("echoes the original call for exit 5", () => {
		const target = { module: "perks", command: "list", argv: ["perks", "list", "--json"] };
		expect(failureNext(new CliError("x", 5), target)).toEqual(["jfloor perks list --json"]);
	});

	it("names git pull for a manifest the CLI cannot read, whatever the exit code", () => {
		expect(failureNext(new CliError("x", 1, { code: "ManifestInvalid" }), { manifest: true })).toEqual(["git pull"]);
	});

	it("names jfloor login for a CLI J-OS does not expose", () => {
		expect(failureNext(new CliError("x", 1, { code: "CliNotExposed" }))).toEqual(["jfloor login"]);
	});

	it("points exit 3 at the command's help, the only approval next there is for a call that was not held", () => {
		const target = { module: "perks", command: "list", argv: ["perks", "list"] };
		expect(failureNext(new CliError("x", 3), target)).toEqual(["jfloor perks list --help (approval required)"]);
	});

	it("retries the call for another manifest failure instead of pointing at help", () => {
		const target = { argv: ["perks", "list"], manifest: true };
		expect(failureNext(new CliError("x", 1, { code: "ServerFailed" }), target)).toEqual(["jfloor perks list"]);
	});
});
