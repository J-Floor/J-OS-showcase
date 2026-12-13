import { describe, expect, it } from "vitest";

import { argumentSpecs, limitOf, parseCall, parseGlobal, RESERVED_FLAGS } from "./flags.ts";
import { fixtureManifest } from "./fixtures/manifest.fixture.ts";

const decide = fixtureManifest.commands.find((entry) => entry.command === "perks.decide");
const list = fixtureManifest.commands.find((entry) => entry.command === "perks.list");

describe("argumentSpecs", () => {
	it("reads required, optional and kinds from the validator", () => {
		expect(argumentSpecs(decide?.args)._unsafeUnwrap()).toEqual([
			{ name: "requestId", flag: "request-id", kind: "id", optional: false, table: "perkRequests" },
			{ name: "approve", flag: "approve", kind: "boolean", optional: false },
			{ name: "note", flag: "note", kind: "string", optional: true },
		]);
	});

	it("reads the resolvable mark the manifest puts on an id arg", () => {
		const args = {
			type: "object",
			value: {
				personId: { fieldType: { type: "id", tableName: "people" }, optional: false, resolvable: true },
				perkRequestId: { fieldType: { type: "id", tableName: "perkRequests" }, optional: false },
			},
		};
		expect(argumentSpecs(args)._unsafeUnwrap()).toEqual([
			{ name: "personId", flag: "person-id", kind: "id", optional: false, table: "people", resolvable: true },
			{ name: "perkRequestId", flag: "perk-request-id", kind: "id", optional: false, table: "perkRequests" },
		]);
	});

	it("reads no flags from an empty validator", () => {
		expect(argumentSpecs({ type: "object", value: {} })._unsafeUnwrap()).toEqual([]);
	});

	it.each(RESERVED_FLAGS.filter((flag) => flag !== "limit"))(
		"refuses an argument that uses the reserved flag --%s as a manifest error",
		(flag) => {
			const args = { type: "object", value: { [flag]: { fieldType: { type: "string" } } } };
			const error = argumentSpecs(args)._unsafeUnwrapErr();
			expect(error.code).toBe("ManifestInvalid");
			expect(error.message).toContain(`reserved flag --${flag}`);
		}
	);

	it("lets a command define its own limit argument", () => {
		const args = { type: "object", value: { limit: { fieldType: { type: "number" } } } };
		expect(argumentSpecs(args)._unsafeUnwrap()).toEqual([
			{ name: "limit", flag: "limit", kind: "number", optional: false },
		]);
	});
});

describe("parseCall", () => {
	const specs = argumentSpecs(decide?.args)._unsafeUnwrap();

	it("turns flags into the Convex argument names", () => {
		const parsed = parseCall(["--request-id", "abc", "--approve", "--note", "ok"], specs);
		expect(parsed._unsafeUnwrap().args).toEqual({
			requestId: "abc",
			approve: true,
			note: "ok",
		});
	});

	it("names the missing required flag", () => {
		const parsed = parseCall(["--approve"], specs);
		expect(parsed._unsafeUnwrapErr().message).toBe("Missing --request-id.");
		expect(parsed._unsafeUnwrapErr().code).toBe("ArgumentMissing");
	});

	it("refuses a flag the command does not take", () => {
		const parsed = parseCall(["--request-id", "abc", "--approve", "--bogus"], specs);
		expect(parsed.isErr()).toBe(true);
	});

	it("reads numbers and rejects text", () => {
		const numbered = argumentSpecs(list?.args)._unsafeUnwrap();
		expect(parseCall(["--limit", "5"], numbered)._unsafeUnwrap().args).toEqual({ limit: 5 });
		expect(parseCall(["--limit", "many"], numbered).isErr()).toBe(true);
	});

	it("treats a required switch as missing when neither form is given", () => {
		const parsed = parseCall(["--request-id", "abc"], specs);
		expect(parsed._unsafeUnwrapErr().message).toBe("Missing --approve or --no-approve.");
		expect(parsed._unsafeUnwrapErr().code).toBe("ArgumentMissing");
	});

	it("accepts --no-flag as false for a required switch", () => {
		const parsed = parseCall(["--request-id", "abc", "--no-approve"], specs);
		expect(parsed._unsafeUnwrap().args).toEqual({ requestId: "abc", approve: false });
	});

	it("keeps the display limit out of a command that has its own limit argument", () => {
		const numbered = argumentSpecs(list?.args)._unsafeUnwrap();
		const parsed = parseCall(["--limit", "5"], numbered)._unsafeUnwrap();
		expect(parsed.global.limit).toBeUndefined();
		expect(parsed.args).toEqual({ limit: 5 });
	});
});

describe("parseGlobal", () => {
	it("reads the global flags and the words in order", () => {
		const parsed = parseGlobal(["perks", "list", "--json", "--limit", "3"]);
		const call = parsed._unsafeUnwrap();
		expect(call.positionals).toEqual(["perks", "list"]);
		expect(call.global.json).toBe(true);
		expect(call.global.limit).toBe(3);
	});

	it("allows a flag that takes no value before the module word", () => {
		const call = parseGlobal(["--json", "perks", "list"])._unsafeUnwrap();
		expect(call.global.json).toBe(true);
		expect(call.positionals).toEqual(["perks", "list"]);
	});

	it.each([
		[["--help", "--deployment", "dev"], []],
		[["--deployment", "prod"], []],
		[["--help", "--all", "--deployment", "dev"], []],
		[["--limit", "3", "perks", "list"], ["perks", "list"]],
		[["perks", "--deployment=dev", "list"], ["perks", "list"]],
	])("reads a known value flag at any position: %j", (argv, words) => {
		const call = parseGlobal(argv)._unsafeUnwrap();
		expect(call.positionals).toEqual(words);
	});

	it("reads the deployment and help flags before the module word", () => {
		const call = parseGlobal(["--help", "--all", "--deployment", "dev"])._unsafeUnwrap();
		expect(call.global).toMatchObject({ help: true, all: true, deployment: "dev" });
	});

	it("needs a value after a value flag", () => {
		const error = parseGlobal(["--deployment"])._unsafeUnwrapErr();
		expect(error.message).toBe("--deployment needs a value.");
	});

	it("refuses an unknown flag before the module word", () => {
		const error = parseGlobal(["--bogus", "perks"])._unsafeUnwrapErr();
		expect(error.message).toContain("Unknown flag --bogus before the command words.");
	});

	it("does not mistake a command flag's value for the command word", () => {
		const call = parseGlobal(["perks", "decide", "--request-id", "abc"])._unsafeUnwrap();
		expect(call.positionals).toEqual(["perks", "decide"]);
	});
});

describe("limitOf", () => {
	it("uses the default when no limit is given, and ignores a limit that is not a whole number", () => {
		expect(limitOf({ help: false, all: false, json: false, full: false, stdin: false })).toBe(20);
		expect(limitOf({ help: false, all: false, json: false, full: false, stdin: false, limit: Number.NaN })).toBe(20);
		expect(limitOf({ help: false, all: false, json: false, full: false, stdin: false, limit: 3 })).toBe(3);
	});
});
