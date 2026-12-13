import { ConvexHttpClient } from "convex/browser";
import { err, ok } from "neverthrow";
import { describe, expect, it } from "vitest";

import { CliError } from "./cliError.ts";
import {
	convexClient,
	jwtExpirySeconds,
	refreshDelayMs,
	TOKEN_REFRESH_LEAD_MS,
	type SessionDeps,
} from "./session.ts";
import { memoryKeychain, scriptedFetch } from "./testSupport.ts";

const SITE = "https://example.convex.site";
const CONVEX = "https://example.convex.cloud";
const NOW_MS = Date.parse("2026-12-12T13:00:00Z");

function encode(value: unknown): string {
	return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function jwt(claims: Record<string, unknown>): string {
	return `${encode({ alg: "RS256" })}.${encode(claims)}.signature`;
}

function sessionDeps(
	fetcher: typeof fetch,
	keychainValue: string | null
): SessionDeps {
	const keychain = memoryKeychain();
	if (keychainValue !== null) keychain.values.set("dev", keychainValue);
	return {
		fetch: fetcher,
		now: () => NOW_MS,
		token: { keychain, configDir: "/nonexistent-jfloor-test" },
		endpoints: () => Promise.resolve(ok({ convexUrl: CONVEX, siteUrl: SITE })),
	};
}

describe("jwtExpirySeconds", () => {
	it("reads exp from the payload", () => {
		expect(
			jwtExpirySeconds(jwt({ exp: 1_800_000_000 }))._unsafeUnwrap()
		).toBe(1_800_000_000);
	});

	it("fails when exp is missing or the token is malformed", () => {
		expect(jwtExpirySeconds(jwt({ sub: "x" })).isErr()).toBe(true);
		expect(jwtExpirySeconds("not-a-jwt").isErr()).toBe(true);
	});
});

describe("refreshDelayMs", () => {
	it("refreshes 60 s before exp", () => {
		const exp = NOW_MS / 1000 + 3600;
		expect(refreshDelayMs(exp, NOW_MS)).toBe(
			3600_000 - TOKEN_REFRESH_LEAD_MS
		);
	});

	it("never schedules sooner than the floor when exp is already near or past", () => {
		expect(refreshDelayMs(NOW_MS / 1000 - 10, NOW_MS)).toBe(5_000);
	});
});

describe("convexClient", () => {
	it("exits 2 when there is no stored session", async () => {
		const { fetch } = scriptedFetch([]);
		const result = await convexClient("dev", sessionDeps(fetch, null));
		expect(result._unsafeUnwrapErr().exitCode).toBe(2);
	});

	it("exits 2 when J-OS rejects the session", async () => {
		const { fetch, requests } = scriptedFetch([
			{ status: 401, body: { error: "unauthorized" } },
		]);
		const result = await convexClient(
			"dev",
			sessionDeps(fetch, "session-x")
		);
		expect(result._unsafeUnwrapErr().exitCode).toBe(2);
		expect(requests[0]?.url).toBe(`${SITE}/api/auth/convex/token`);
	});

	it("exits 5 on a network failure", async () => {
		const { fetch } = scriptedFetch([
			{ networkError: "getaddrinfo ENOTFOUND" },
		]);
		const result = await convexClient(
			"dev",
			sessionDeps(fetch, "session-x")
		);
		expect(result._unsafeUnwrapErr().exitCode).toBe(5);
	});

	it("fetches the Convex JWT with the bearer session and returns a client", async () => {
		const token = jwt({ exp: NOW_MS / 1000 + 3600, client: "cli" });
		const { fetch, requests } = scriptedFetch([
			{ status: 200, body: { token } },
		]);
		const result = await convexClient(
			"dev",
			sessionDeps(fetch, "session-x")
		);
		expect(result.isOk()).toBe(true);
		expect(result._unsafeUnwrap()).toBeInstanceOf(ConvexHttpClient);
		const headers = new Headers(requests[0]?.init?.headers);
		expect(headers.get("authorization")).toBe("Bearer session-x");
		expect(requests[0]?.init?.redirect).toBe("error");
	});

	it("exits 1 when the JWT has no exp", async () => {
		const { fetch } = scriptedFetch([
			{ status: 200, body: { token: jwt({ sub: "x" }) } },
		]);
		const result = await convexClient(
			"dev",
			sessionDeps(fetch, "session-x")
		);
		expect(result._unsafeUnwrapErr().exitCode).toBe(1);
		expect(result._unsafeUnwrapErr()).toBeInstanceOf(CliError);
	});

	it("passes endpoint failures through", async () => {
		const deps: SessionDeps = {
			...sessionDeps(scriptedFetch([]).fetch, "session-x"),
			endpoints: () => Promise.resolve(err(new CliError("No env file", 1))),
		};
		const result = await convexClient("dev", deps);
		expect(result._unsafeUnwrapErr().message).toBe("No env file");
	});
});
