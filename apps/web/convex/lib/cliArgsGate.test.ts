import { v } from "convex/values";
import { describe, expect, it } from "vitest";

import { gatedInHandler } from "./functions.ts";

const SPEC = {
	command: "x.y",
	entity: "thing",
	done: "done",
	action: "act",
	target: "none",
	describe: "d",
	whenToUse: "w",
};

function argumentNamesOf(function_: object): string[] {
	const exported = (function_ as { exportArgs: () => string }).exportArgs();
	const args = JSON.parse(exported) as { value?: Record<string, unknown> };
	return Object.keys(args.value ?? {});
}

describe("the CLI args gate on a bare handler", () => {
	it("adds the approval id to a bare handler that needs an approval", () => {
		const function_ = gatedInHandler
			.viaCli({ ...SPEC, approval: ["delete"] })
			.asMutation(() => Promise.resolve(null));
		expect(argumentNamesOf(function_)).toEqual(["approvalId"]);
	});

	it("leaves a bare handler with no CLI rules as it is", () => {
		const function_ = gatedInHandler
			.viaCli({ ...SPEC, approval: [] })
			.asQuery(() => Promise.resolve(null));
		expect(argumentNamesOf(function_)).toEqual([]);
	});
});

describe("the CLI args gate refuses args that are not an object of validators", () => {
	it("refuses a validator object when the spec forbids an arg", () => {
		expect(() =>
			gatedInHandler
				.viaCli({ ...SPEC, forbiddenArgs: ["force"] })
				.asMutation({
					args: v.object({ force: v.boolean() }),
					handler: () => Promise.resolve(null),
				})
		).toThrow(/object of validators/);
	});

	it("accepts an object literal of validators with the same spec", () => {
		expect(() =>
			gatedInHandler
				.viaCli({ ...SPEC, forbiddenArgs: ["force"] })
				.asMutation({
					args: { force: v.boolean() },
					handler: () => Promise.resolve(null),
				})
		).not.toThrow();
	});
});
