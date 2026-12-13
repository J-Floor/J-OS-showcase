import { describe, expect, it } from "vitest";

import { deployment, endpoints, readEnvironmentValue } from "./config.ts";

describe("deployment", () => {
	it.each([
		{ name: "defaults to prod", flag: undefined, env: {}, want: "prod" },
		{ name: "takes the flag", flag: "dev", env: {}, want: "dev" },
		{
			name: "takes JFLOOR_DEPLOYMENT",
			flag: undefined,
			env: { JFLOOR_DEPLOYMENT: "dev" },
			want: "dev",
		},
		{
			name: "flag beats env",
			flag: "prod",
			env: { JFLOOR_DEPLOYMENT: "dev" },
			want: "prod",
		},
	])("$name", ({ flag, env, want }) => {
		expect(deployment(flag, env)._unsafeUnwrap()).toBe(want);
	});

	it("refuses an unknown deployment with exit 1", () => {
		const result = deployment("staging", {});
		expect(result.isErr()).toBe(true);
		expect(result._unsafeUnwrapErr().exitCode).toBe(1);
	});
});

function unusedProduction(): string | null {
	throw new Error("prod endpoints not expected here");
}

function developmentDeps(readEnvironmentFile: () => string | null) {
	return {
		readEnvironmentFile,
		readProductionEndpointsFile: unusedProduction,
	};
}

describe("endpoints", () => {
	it("reads the prod URLs from the checkout's endpoints file", () => {
		const production = endpoints("prod", {
			readEnvironmentFile: () => null,
			readProductionEndpointsFile: () =>
				JSON.stringify({
					convexUrl: "https://example.convex.cloud",
					siteUrl: "https://example.convex.site",
				}),
		});
		expect(production._unsafeUnwrap()).toEqual({
			convexUrl: "https://example.convex.cloud",
			siteUrl: "https://example.convex.site",
		});
	});

	it("exits 1 and says to git pull when the prod endpoints file is missing", () => {
		const result = endpoints("prod", {
			readEnvironmentFile: () => null,
			readProductionEndpointsFile: () => null,
		});
		expect(result._unsafeUnwrapErr().exitCode).toBe(1);
		expect(result._unsafeUnwrapErr().message).toContain("git pull");
	});

	it("reads VITE_CONVEX_URL from apps/web/.env.local for dev and derives the site URL", () => {
		const text =
			'CONVEX_DEPLOYMENT=dev:example\nVITE_CONVEX_URL="https://example.convex.cloud"\n';
		const development = endpoints(
			"dev",
			developmentDeps(() => text)
		);
		expect(development._unsafeUnwrap()).toEqual({
			convexUrl: "https://example.convex.cloud",
			siteUrl: "https://example.convex.site",
		});
	});

	it("exits 1 and points at bunx convex dev when .env.local is missing", () => {
		const result = endpoints(
			"dev",
			developmentDeps(() => null)
		);
		expect(result._unsafeUnwrapErr().exitCode).toBe(1);
		expect(result._unsafeUnwrapErr().message).toContain(
			"bunx convex dev once in apps/web"
		);
	});

	it("exits 1 when VITE_CONVEX_URL is absent", () => {
		const result = endpoints(
			"dev",
			developmentDeps(() => "CONVEX_DEPLOYMENT=dev:x\n")
		);
		expect(result._unsafeUnwrapErr().exitCode).toBe(1);
		expect(result._unsafeUnwrapErr().message).toContain(
			"bunx convex dev once in apps/web"
		);
	});
});

describe("readEnvironmentValue", () => {
	it("finds a key and strips quotes", () => {
		expect(
			readEnvironmentValue(
				"A=1\nVITE_CONVEX_URL='https://x.convex.cloud'\n",
				"VITE_CONVEX_URL"
			)
		).toBe("https://x.convex.cloud");
	});

	it("returns undefined for a missing key", () => {
		expect(readEnvironmentValue("A=1\n", "B")).toBeUndefined();
	});
});
