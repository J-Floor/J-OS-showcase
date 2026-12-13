import { describe, expect, it, vi } from "vitest";

import {
	type ClaimOutcome,
	type PairingPollDeps,
	type PairingStartDeps,
	pollPairingResponse,
	startPairingResponse,
} from "./http.ts";
import { hashPairingSecret } from "./secrets.ts";

const SECRET = "a".repeat(64);
const HEADERS = { "Cache-Control": "no-store", "X-Test": "1" };
const TTL_MS = 5_000;

function post(body: unknown, isRaw = false): Request {
	return new Request("https://example.com/pair", {
		method: "POST",
		headers: { "cf-connecting-ip": "203.0.113.7" },
		body: isRaw ? (body as string) : JSON.stringify(body),
	});
}

function startDeps(
	overrides: Partial<PairingStartDeps<unknown>> = {}
): PairingStartDeps<unknown> {
	return {
		limit: () => Promise.resolve(true),
		start: () => Promise.resolve(true),
		now: () => 1_000,
		ttlMs: TTL_MS,
		headers: HEADERS,
		...overrides,
	};
}

function pollDeps(overrides: Partial<PairingPollDeps> = {}): PairingPollDeps {
	return {
		limit: () => Promise.resolve(true),
		claim: () => Promise.resolve({ status: "pending" as const }),
		now: () => 1_000,
		headers: HEADERS,
		...overrides,
	};
}

describe("startPairingResponse", () => {
	it("returns a code, a poll secret and the expiry, and stores only their hashes", async () => {
		const didStart = vi.fn(() => Promise.resolve(true));
		const response = await startPairingResponse(
			post({}),
			{ from: "test" },
			startDeps({ start: didStart })
		);
		expect(response.status).toBe(200);
		expect(response.headers.get("X-Test")).toBe("1");
		const body = (await response.json()) as Record<string, unknown>;
		expect(body.code).toMatch(/^[0-9a-f]{64}$/);
		expect(body.pollSecret).toMatch(/^[0-9a-f]{64}$/);
		expect(body.expiresAt).toBe(1_000 + TTL_MS);
		const [hashes, extra, now] = didStart.mock.calls[0] as unknown as [
			{ codeHash: string; pollSecretHash: string },
			unknown,
			number,
		];
		expect(hashes.codeHash).toBe(
			await hashPairingSecret(body.code as string)
		);
		expect(hashes.pollSecretHash).toBe(
			await hashPairingSecret(body.pollSecret as string)
		);
		expect(extra).toEqual({ from: "test" });
		expect(now).toBe(1_000);
	});

	it("answers 429 when rate-limited, keyed on the caller IP, and stores nothing", async () => {
		const isAllowed = vi.fn(() => Promise.resolve(false));
		const didStart = vi.fn(() => Promise.resolve(true));
		const response = await startPairingResponse(
			post({}),
			{},
			startDeps({ limit: isAllowed, start: didStart })
		);
		expect(response.status).toBe(429);
		expect(await response.json()).toEqual({ error: "rate-limited" });
		expect(isAllowed).toHaveBeenCalledWith("203.0.113.7");
		expect(didStart).not.toHaveBeenCalled();
	});

	it("answers 503 busy when the store refuses", async () => {
		const response = await startPairingResponse(
			post({}),
			{},
			startDeps({ start: () => Promise.resolve(false) })
		);
		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({ error: "busy" });
	});

	it("keys the limit on 'unknown' when no caller IP header is sent", async () => {
		const isAllowed = vi.fn(() => Promise.resolve(true));
		const request = new Request("https://example.com/pair", {
			method: "POST",
		});
		await startPairingResponse(
			request,
			{},
			startDeps({ limit: isAllowed })
		);
		expect(isAllowed).toHaveBeenCalledWith("unknown");
	});
});

describe("pollPairingResponse", () => {
	it.each([
		["missing body", "", true],
		["not JSON", "{", true],
		["no pollSecret", {}, false],
		["non-string", { pollSecret: 5 }, false],
		["wrong shape", { pollSecret: "short" }, false],
		["uppercase hex", { pollSecret: "A".repeat(64) }, false],
	])("answers 400 for %s without claiming", async (_name, body, isRaw) => {
		const claim = vi.fn(() =>
			Promise.resolve({ status: "pending" as const })
		);
		const response = await pollPairingResponse(
			post(body, isRaw),
			pollDeps({ claim })
		);
		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({ error: "bad-request" });
		expect(claim).not.toHaveBeenCalled();
	});

	it("answers 429 when rate-limited, without claiming", async () => {
		const isAllowed = vi.fn(() => Promise.resolve(false));
		const claim = vi.fn(() =>
			Promise.resolve({ status: "pending" as const })
		);
		const response = await pollPairingResponse(
			post({ pollSecret: SECRET }),
			pollDeps({ limit: isAllowed, claim })
		);
		expect(response.status).toBe(429);
		expect(isAllowed).toHaveBeenCalledWith("203.0.113.7");
		expect(claim).not.toHaveBeenCalled();
	});

	it.each([
		["pending", 200],
		["unknown", 404],
		["expired", 410],
		["denied", 403],
	] as const)("maps a %s claim to %i", async (status, code) => {
		const response = await pollPairingResponse(
			post({ pollSecret: SECRET }),
			pollDeps({ claim: () => Promise.resolve({ status }) })
		);
		expect(response.status).toBe(code);
		expect(response.headers.get("X-Test")).toBe("1");
		expect(await response.json()).toEqual({ status });
	});

	it("answers paired with the claim's body after the status", async () => {
		const outcome: ClaimOutcome = {
			status: "paired",
			body: { token: "t".repeat(64) },
		};
		const claim = vi.fn(() => Promise.resolve(outcome));
		const response = await pollPairingResponse(
			post({ pollSecret: SECRET }),
			pollDeps({ claim })
		);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			status: "paired",
			token: "t".repeat(64),
		});
		const [pollSecretHash, now] = claim.mock.calls[0] as unknown as [
			string,
			number,
		];
		expect(pollSecretHash).toBe(await hashPairingSecret(SECRET));
		expect(now).toBe(1_000);
	});
});

describe("startPairingResponse extraBody", () => {
	it("adds the extra body fields the code derives, beside the core fields", async () => {
		const response = await startPairingResponse(
			post({}),
			{},
			startDeps({
				extraBody: (code) => ({
					url: `https://example.com/?code=${code}`,
				}),
			})
		);
		const body = (await response.json()) as {
			code: string;
			url: string;
		};
		expect(body.url).toBe(`https://example.com/?code=${body.code}`);
		expect(body.code).toMatch(/^[0-9a-f]{64}$/);
	});
});
