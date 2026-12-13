import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";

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
