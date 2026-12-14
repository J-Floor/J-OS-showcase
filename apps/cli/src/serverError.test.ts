import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";

import { argumentSpecs } from "./flags.ts";
import { callFailure } from "./serverError.ts";

describe("callFailure", () => {
	it("maps an argument rejection to exit 1, ArgumentInvalid, not retryable", () => {
		const error = callFailure(
			new Error("[Request ID: abc] Server Error\nArgumentValidationError: Value does not match")
		);
		expect(error.exitCode).toBe(1);
		expect(error.code).toBe("ArgumentInvalid");
		expect(error.retryable).toBe(false);
	});

	it("maps a plain Error from the server to exit 1, ServerFailed, not retryable", () => {
		const error = callFailure(new Error("boom inside the function"));
		expect(error.exitCode).toBe(1);
		expect(error.code).toBe("ServerFailed");
		expect(error.retryable).toBe(false);
		expect(error.message).not.toContain("boom");
	});

	it("maps a fetch failure to exit 5, retryable", () => {
		const error = callFailure(new TypeError("fetch failed"));
		expect(error.exitCode).toBe(5);
		expect(error.retryable).toBe(true);
	});

	it("maps a timeout and a refused connection to exit 5, retryable", () => {
		const timeout = Object.assign(new Error("The operation timed out"), { name: "TimeoutError" });
		const refused = Object.assign(new Error("connect failed"), { code: "ECONNREFUSED" });
		expect(callFailure(timeout).exitCode).toBe(5);
		expect(callFailure(refused).exitCode).toBe(5);
	});

	it("maps a refusal by its ConvexError code", () => {
		expect(callFailure(new ConvexError({ code: "NotAuthenticated", message: "x" })).exitCode).toBe(2);
		expect(callFailure(new ConvexError({ code: "CliApprovalRequired", message: "x" })).exitCode).toBe(3);
	});
});

/** The text Convex gives for a rejected argument, as the dev deployment wrote it. */
function rejected(rest: string): Error {
	return new Error(`[Request ID: abc] Server Error\nArgumentValidationError: ${rest}`);
}

describe("callFailure on a rejected argument", () => {
	const specs = argumentSpecs(
		{
			type: "object",
			value: {
				startsAtLocal: { fieldType: { type: "string" }, optional: false },
				dueDate: { fieldType: { type: "number" }, optional: true },
				subject: {
					fieldType: {
						type: "union",
						value: [
							{
								type: "object",
								value: {
									person: { fieldType: { type: "string" }, optional: false },
									side: { fieldType: { type: "union", value: [{ type: "literal", value: "about" }, { type: "literal", value: "by" }] }, optional: true },
								},
							},
							{ type: "object", value: { entity: { fieldType: { type: "string" }, optional: false } } },
						],
					},
					optional: false,
				},
				filter: { fieldType: { type: "object", value: { actor: { fieldType: { type: "string" }, optional: true } } }, optional: true },
			},
		},
		{ fields: { startsAtLocal: { kind: "zoned" }, dueDate: { kind: "date" } }, tables: {} }
	)._unsafeUnwrap();

	it("names the flag that took the value and the format it takes", () => {
		const error = callFailure(
			new Error('ArgumentValidationError: Value does not match validator.\nPath: .startsAtLocal\nValue: "tomorrow"\nValidator: v.string()'),
			specs
		);
		expect(error.code).toBe("ArgumentInvalid");
		expect(error.message).toBe('--starts-at-local did not take this value. Use "YYYY-MM-DD HH:MM", e.g. 2026-12-17 18:00.');
	});

	it("names a top-level date by its flag", () => {
		const error = callFailure(rejected("Value does not match validator.\nPath: .dueDate\nValue: \"x\"\nValidator: v.number()"), specs);
		expect(error.message).toBe("--due-date did not take this value. Use <YYYY-MM-DD>, e.g. 2026-12-31.");
	});

	it("answers a union's path with the flags of its members", () => {
		const error = callFailure(
			rejected("Value does not match validator.\nPath: .subject\nValue: {person: \"x\", side: \"sideways\"}\nValidator: v.union(v.object({person: v.string(), side: ...}), v.object({entity: v.string()}))"),
			specs
		);
		expect(error.message).toBe("Use one of --person or --entity.");
	});

	it("names the flag of a nested path by its top-level argument", () => {
		const error = callFailure(rejected("Value does not match validator.\nPath: .filter.actor\nValue: 5\nValidator: v.string()"), specs);
		expect(error.message).toBe("--filter did not take this value. Use '<json>', e.g. {\"key\":\"value\"}.");
	});

	it("names the missing flag when the server reports a missing field, which carries no path", () => {
		const error = callFailure(
			rejected("Object is missing the required field `entity`. Consider wrapping the field validator in `v.optional(...)` if this is expected.\nObject: {}\nValidator: v.object({entity: v.string()})"),
			specs
		);
		expect(error.message).toBe("Missing --entity.");
	});

	it("keeps the server's first sentence when no flag matches", () => {
		const error = callFailure(rejected("Value does not match validator.\nValue: 5"), specs);
		expect(error.message).toBe("Value does not match validator.");
	});
});
