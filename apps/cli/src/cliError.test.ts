import { describe, expect, it } from "vitest";

import { networkError } from "./cliError.ts";

describe("networkError", () => {
	it("names the cause, asks for a retry, and exits 5", () => {
		const error = networkError(new TypeError("fetch failed"));
		expect(error.message).toBe(
			"Cannot reach J-OS (fetch failed). Check your connection and retry."
		);
		expect(error.exitCode).toBe(5);
	});
});
