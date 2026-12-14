import { describe, expect, it } from "vitest";

import { EXIT_FAILED } from "./exitCodes.ts";
import { failureNext } from "./failure.ts";
import {
	loadHostedEndpoints,
	parseHostedEndpoints,
} from "./hostedEndpoints.ts";

const PROD = {
	convexUrl: "https://example.convex.cloud",
	siteUrl: "https://example.convex.site",
};
const CHECKOUT_MESSAGE = "missing or unreadable";

describe("parseHostedEndpoints", () => {
	it("accepts the two Convex URLs", () => {
		expect(parseHostedEndpoints(PROD)._unsafeUnwrap()).toEqual(PROD);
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
			parseHostedEndpoints(value)._unsafeUnwrapErr().exitCode
		).toBe(EXIT_FAILED);
	});
});

describe("loadHostedEndpoints", () => {
	it("reads both URLs from the endpoints file", () => {
		const loaded = loadHostedEndpoints(() => JSON.stringify(PROD));
		expect(loaded._unsafeUnwrap()).toEqual(PROD);
	});

	it("exits 1 and says the endpoints are missing when the file is missing", () => {
		const failure = loadHostedEndpoints(() => null)._unsafeUnwrapErr();
		expect(failure.exitCode).toBe(EXIT_FAILED);
		expect(failure.message).toContain(CHECKOUT_MESSAGE);
	});

	it("exits 1 with the same message when the file is not JSON", () => {
		const failure = loadHostedEndpoints(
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
			loadHostedEndpoints(() => text)._unsafeUnwrapErr().exitCode
		).toBe(EXIT_FAILED);
	});
});

describe("the next line for an unreadable endpoints file", () => {
	it("points at git pull, the only fix", () => {
		const failure = loadHostedEndpoints(() => null)._unsafeUnwrapErr();
		expect(failureNext(failure)).toEqual(["git pull"]);
	});
});
