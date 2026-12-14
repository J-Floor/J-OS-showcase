import { describe, expect, it } from "vitest";

import { argumentSpecs, DEFAULT_LIMIT, limitOf, parseCall, parseGlobal, RESERVED_FLAGS, withPagination } from "./flags.ts";
import { fixtureManifest } from "./fixtures/manifest.fixture.ts";

const decide = fixtureManifest.commands.find((entry) => entry.command === "perks.decide");
const list = fixtureManifest.commands.find((entry) => entry.command === "perks.list");

describe("argumentSpecs", () => {
	it("reads required, optional and kinds from the validator", () => {
		expect(argumentSpecs(decide?.args)._unsafeUnwrap()).toEqual([
			{ name: "requestId", flag: "request", kind: "id", optional: false, table: "perkRequests" },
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
			{ name: "personId", flag: "person", kind: "id", optional: false, table: "people", resolvable: true },
			{ name: "perkRequestId", flag: "perk-request", kind: "id", optional: false, table: "perkRequests" },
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
		const parsed = parseCall(["--request", "abc", "--approve", "--note", "ok"], specs);
		expect(parsed._unsafeUnwrap().args).toEqual({
			requestId: "abc",
			approve: true,
			note: "ok",
		});
	});

	it("names the missing required flag", () => {
		const parsed = parseCall(["--approve"], specs);
		expect(parsed._unsafeUnwrapErr().message).toBe("Missing --request.");
		expect(parsed._unsafeUnwrapErr().code).toBe("ArgumentMissing");
	});

	it("refuses a flag the command does not take", () => {
		const parsed = parseCall(["--request", "abc", "--approve", "--bogus"], specs);
		expect(parsed.isErr()).toBe(true);
	});

	it("reads numbers and rejects text", () => {
		const numbered = argumentSpecs(list?.args)._unsafeUnwrap();
		expect(parseCall(["--limit", "5"], numbered)._unsafeUnwrap().args).toEqual({ limit: 5 });
		expect(parseCall(["--limit", "many"], numbered).isErr()).toBe(true);
	});

	it("treats a required switch as missing when neither form is given", () => {
		const parsed = parseCall(["--request", "abc"], specs);
		expect(parsed._unsafeUnwrapErr().message).toBe("Missing --approve or --no-approve.");
		expect(parsed._unsafeUnwrapErr().code).toBe("ArgumentMissing");
	});

	it("accepts --no-flag as false for a required switch", () => {
		const parsed = parseCall(["--request", "abc", "--no-approve"], specs);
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
		const call = parseGlobal(["perks", "decide", "--request", "abc"])._unsafeUnwrap();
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

describe("choice args", () => {
	const module = {
		fieldType: {
			type: "union",
			value: [
				{ type: "literal", value: "people" },
				{ type: "literal", value: "perks" },
			],
		},
		optional: true,
	};
	const specs = argumentSpecs({ type: "object", value: { module } })._unsafeUnwrap();

	it("reads a union of string literals as a choice with its words", () => {
		expect(specs).toEqual([
			{ name: "module", flag: "module", kind: "choice", optional: true, choices: ["people", "perks"] },
		]);
	});

	it("takes the bare word", () => {
		expect(parseCall(["--module", "perks"], specs)._unsafeUnwrap().args).toEqual({ module: "perks" });
	});

	it.each([["a word outside the list"], ["a JSON string"]])("refuses %s and names the allowed words", (value) => {
		const error = parseCall(["--module", value], specs)._unsafeUnwrapErr();
		expect(error.message).toBe("--module takes one of: people, perks.");
	});

	it("keeps a mixed union as JSON", () => {
		const mixed = {
			fieldType: { type: "union", value: [{ type: "literal", value: "a" }, { type: "number" }] },
			optional: false,
		};
		expect(argumentSpecs({ type: "object", value: { mixed } })._unsafeUnwrap()).toEqual([
			{ name: "mixed", flag: "mixed", kind: "json", optional: false },
		]);
	});
});

describe("pagination", () => {
	const paginated = {
		type: "object",
		value: {
			text: { fieldType: { type: "string" }, optional: false },
			paginationOpts: {
				fieldType: {
					type: "object",
					value: { numItems: { fieldType: { type: "number" }, optional: false } },
				},
				optional: false,
			},
		},
	};

	it("offers no flag for the pagination argument", () => {
		expect(argumentSpecs(paginated)._unsafeUnwrap().map((spec) => spec.flag)).toEqual(["text"]);
	});

	it("sends numItems from the default and a null cursor when no --limit is given", () => {
		const specs = argumentSpecs(paginated)._unsafeUnwrap();
		const call = parseCall(["--text", "ada"], specs)._unsafeUnwrap();
		expect(withPagination(call, paginated).args).toEqual({
			text: "ada",
			paginationOpts: { numItems: DEFAULT_LIMIT, cursor: null },
		});
	});

	it("uses --limit as the page size", () => {
		const specs = argumentSpecs(paginated)._unsafeUnwrap();
		const call = parseGlobal(["x", "y", "--limit", "7"])._unsafeUnwrap();
		const parsed = parseCall(["--text", "ada"], specs)._unsafeUnwrap();
		expect(withPagination({ ...parsed, global: call.global }, paginated).args.paginationOpts).toEqual({
			numItems: 7,
			cursor: null,
		});
	});

	it("leaves a command without pagination alone", () => {
		const call = parseCall([], [])._unsafeUnwrap();
		expect(withPagination(call, list?.args)).toBe(call);
	});
});

describe("clearable, union and id flags", () => {
	const text = { fieldType: { type: "union", value: [{ type: "string" }, { type: "null" }] }, optional: true };
	const subject = {
		fieldType: {
			type: "union",
			value: [
				{ type: "object", value: { person: { fieldType: { type: "string" }, optional: false }, side: { fieldType: { type: "union", value: [{ type: "literal", value: "about" }, { type: "literal", value: "by" }] }, optional: false } } },
				{ type: "object", value: { entity: { fieldType: { type: "string" }, optional: false } } },
			],
		},
		optional: true,
	};
	const decision = {
		fieldType: {
			type: "union",
			value: [
				{ type: "object", value: { kind: { fieldType: { type: "literal", value: "deny" }, optional: false } } },
				{ type: "object", value: { kind: { fieldType: { type: "literal", value: "guest" }, optional: false }, until: { fieldType: { type: "number" }, optional: true } } },
			],
		},
		optional: true,
	};
	const specs = argumentSpecs({ type: "object", value: { description: text, subject, decision } })._unsafeUnwrap();

	it("clears a clearable flag with --no-<flag>, which sends null", () => {
		const parsed = parseCall(["--no-description"], specs)._unsafeUnwrap();
		expect(parsed.args).toEqual({ description: null });
	});

	it("refuses a value and --no-<flag> for the same clearable flag", () => {
		expect(parseCall(["--description", "x", "--no-description"], specs)._unsafeUnwrapErr().message).toContain("cannot be used together");
	});

	it("builds the union member the flags name, and only that member", () => {
		expect(parseCall(["--entity", "perks:abc"], specs)._unsafeUnwrap().args).toEqual({ subject: { entity: "perks:abc" } });
		expect(parseCall(["--person", "abc", "--side", "about"], specs)._unsafeUnwrap().args).toEqual({ subject: { person: "abc", side: "about" } });
		expect(parseCall(["--person", "abc", "--entity", "x"], specs)._unsafeUnwrapErr().message).toContain("not both");
		expect(parseCall(["--decision", "deny", "--until", "5"], specs)._unsafeUnwrapErr().message).toContain("belongs to --decision guest");
	});

	it("builds a tagged union member with its tag", () => {
		expect(parseCall(["--decision", "guest", "--until", "5"], specs)._unsafeUnwrap().args).toEqual({ decision: { kind: "guest", until: 5 } });
	});

	it("names an id flag after its table, and gives a second id of that table its own name", () => {
		const args = {
			type: "object",
			value: {
				personId: { fieldType: { type: "id", tableName: "people" }, optional: false, resolvable: true },
				hostedById: { fieldType: { type: "id", tableName: "people" }, optional: true, resolvable: true },
			},
		};
		expect(argumentSpecs(args)._unsafeUnwrap().map((spec) => spec.flag)).toEqual(["person", "hosted-by"]);
	});
});

describe("negated flags and the tokens after --", () => {
	const specs = argumentSpecs({
		type: "object",
		value: {
			description: { fieldType: { type: "union", value: [{ type: "string" }, { type: "null" }] }, optional: true },
			approve: { fieldType: { type: "boolean" }, optional: false },
		},
	})._unsafeUnwrap();

	it("reads --no-<flag> as its own option: null for a clearable flag, false for a switch", () => {
		expect(parseCall(["--no-description", "--approve"], specs)._unsafeUnwrap().args).toEqual({ description: null, approve: true });
		expect(parseCall(["--no-approve"], specs)._unsafeUnwrap().args).toEqual({ approve: false });
	});

	it("refuses a switch given in both forms", () => {
		expect(parseCall(["--approve", "--no-approve"], specs)._unsafeUnwrapErr().message).toContain("cannot be used together");
	});

	it("refuses a clearable flag's value with its clearing form when the value takes the clearing form as text", () => {
		expect(parseCall(["--description", "--no-description", "--approve"], specs).isErr()).toBe(true);
	});

	it("reads a value that starts with --no- as the value, and never touches tokens after --", () => {
		expect(parseCall(["--description=--no-description", "--approve"], specs)._unsafeUnwrap().args).toEqual({
			description: "--no-description",
			approve: true,
		});
		const after = parseCall(["--approve", "--", "--no-description"], specs)._unsafeUnwrap();
		expect(after.positionals).toEqual(["--no-description"]);
		expect(after.args).toEqual({ approve: true });
	});
});

describe("a list of objects", () => {
	it("is one JSON array flag, never split at its commas", () => {
		const specs = argumentSpecs({
			type: "object",
			value: {
				links: { fieldType: { type: "array", value: { type: "object", value: { label: { fieldType: { type: "string" }, optional: false } } } }, optional: true },
			},
		})._unsafeUnwrap();
		expect(specs[0]).toMatchObject({ flag: "links", kind: "json", array: true });
		const links = '[{"label":"Site","url":"https://example.com"},{"label":"Blog","url":"https://example.com/blog"}]';
		expect(parseCall(["--links", links], specs)._unsafeUnwrap().args).toEqual({ links: JSON.parse(links) as unknown });
	});
});

describe("flag names", () => {
	it("refuses two args that take one flag, which the rule makes a manifest error", () => {
		const error = argumentSpecs({
			type: "object",
			value: { person: { fieldType: { type: "string" }, optional: false }, personId: { fieldType: { type: "string" }, optional: false } },
		})._unsafeUnwrapErr();
		expect(error.code).toBe("ManifestInvalid");
		expect(error.message).toContain("--person");
	});

	it("gives a union's shared field one flag, so members read it alike", () => {
		const union = {
			type: "object",
			value: {
				subject: {
					fieldType: {
						type: "union",
						value: [
							{ type: "object", value: { alpha: { fieldType: { type: "string" }, optional: false }, shared: { fieldType: { type: "number" }, optional: false } } },
							{ type: "object", value: { beta: { fieldType: { type: "string" }, optional: true }, shared: { fieldType: { type: "number" }, optional: false } } },
						],
					},
					optional: false,
				},
			},
		};
		const specs = argumentSpecs(union)._unsafeUnwrap();
		expect(parseCall(["--shared", "1"], specs)._unsafeUnwrap().args).toEqual({ subject: { shared: 1 } });
		expect(parseCall(["--alpha", "a", "--shared", "1"], specs)._unsafeUnwrap().args).toEqual({ subject: { alpha: "a", shared: 1 } });
	});
});
