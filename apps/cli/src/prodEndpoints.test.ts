import { describe, expect, it } from "vitest";

import { EXIT_FAILED } from "./exitCodes.ts";
import { failureNext } from "./failure.ts";
import {
	loadProductionEndpoints,
	parseProductionEndpoints,
} from "./prodEndpoints.ts";

const PROD = {
	convexUrl: "https://example.convex.cloud",
	siteUrl: "https://example.convex.site",
};
const CHECKOUT_MESSAGE = "git pull";

describe("parseProductionEndpoints", () => {
	it("accepts the two Convex URLs", () => {
		expect(parseProductionEndpoints(PROD)._unsafeUnwrap()).toEqual(PROD);
	});

	it.each([
		{
			name: "a foreign host",
			value: { ...PROD, siteUrl: "https://evil.example.com" },
		},
		{
			name: "a non-https scheme",
			value: { ...PROD, convexUrl: "wss://example.convex.cloud" },
		},
		{ name: "a missing site URL", value: { convexUrl: PROD.convexUrl } },
		{ name: "not an object", value: "html" },
	])("refuses $name", ({ value }) => {
		expect(
			parseProductionEndpoints(value)._unsafeUnwrapErr().exitCode
		).toBe(EXIT_FAILED);
	});
});

describe("loadProductionEndpoints", () => {
	it("reads both URLs from the endpoints file", () => {
		const loaded = loadProductionEndpoints(() => JSON.stringify(PROD));
		expect(loaded._unsafeUnwrap()).toEqual(PROD);
	});

	it("exits 1 and says to run jfloor from a checkout when the file is missing", () => {
		const failure = loadProductionEndpoints(() => null)._unsafeUnwrapErr();
		expect(failure.exitCode).toBe(EXIT_FAILED);
		expect(failure.message).toContain(CHECKOUT_MESSAGE);
	});

	it("exits 1 with the same message when the file is not JSON", () => {
		const failure = loadProductionEndpoints(
			() => "{not json"
		)._unsafeUnwrapErr();
		expect(failure.exitCode).toBe(EXIT_FAILED);
		expect(failure.message).toContain(CHECKOUT_MESSAGE);
	});

	it("refuses a file that names a foreign host", () => {
		const text = JSON.stringify({
			...PROD,
			convexUrl: "https://evil.example.com",
		});
		expect(
			loadProductionEndpoints(() => text)._unsafeUnwrapErr().exitCode
		).toBe(EXIT_FAILED);
	});
});

describe("the next line for an unreadable endpoints file", () => {
	it("points at git pull, the only fix", () => {
		const failure = loadProductionEndpoints(() => null)._unsafeUnwrapErr();
		expect(failureNext(failure)).toEqual(["git pull"]);
	});
});
