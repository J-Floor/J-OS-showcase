import { err, ok } from "neverthrow";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
	passesTurnstile,
	turnstileConfig,
	verifyTurnstileToken,
} from "./turnstile.ts";

const HOSTNAMES = ["example.com", "forms.example.com"];
const CONFIG = { secret: "secret", hostnames: HOSTNAMES };
const SITEVERIFY_URL =
	"https://challenges.cloudflare.com/turnstile/v0/siteverify";

function stubFetch(
	response: (url: string, init?: RequestInit) => Promise<Response>
) {
	const fetchMock = vi.fn(response);
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

function verdict(body: unknown) {
	return () => Promise.resolve(Response.json(body));
}

describe("passesTurnstile", () => {
	const expected = { action: "signup", hostnames: HOSTNAMES };

	it("accepts a successful verification for the form's action on a listed hostname", () => {
		expect(
			passesTurnstile(
				{ success: true, action: "signup", hostname: "example.com" },
				expected
			)
		).toBe(true);
	});

	it("rejects an unsuccessful verification", () => {
		expect(
			passesTurnstile(
				{ success: false, action: "signup", hostname: "example.com" },
				expected
			)
		).toBe(false);
	});

	it("rejects a mismatched action", () => {
		expect(
			passesTurnstile(
				{ success: true, action: "visitor", hostname: "example.com" },
				expected
			)
		).toBe(false);
	});

	it("rejects a hostname that is not one of ours", () => {
		expect(
			passesTurnstile(
				{
					success: true,
					action: "signup",
					hostname: "other.example.net",
				},
				expected
			)
		).toBe(false);
	});

	it("rejects a verification with no hostname", () => {
		expect(
			passesTurnstile({ success: true, action: "signup" }, expected)
		).toBe(false);
	});
});

describe("turnstileConfig", () => {
	it("reads the secret and splits the hostnames, trimmed and without blanks", () => {
		expect(
			turnstileConfig({
				TURNSTILE_SECRET: "secret",
				TURNSTILE_HOSTNAMES: " example.com , ,forms.example.com,",
			})
		).toEqual({
			secret: "secret",
			hostnames: ["example.com", "forms.example.com"],
		});
	});

	it("throws a distinct error when the secret is missing", () => {
		expect(() =>
			turnstileConfig({ TURNSTILE_HOSTNAMES: "example.com" })
		).toThrow("Turnstile secret is not configured");
	});

	it("throws a distinct error when TURNSTILE_HOSTNAMES is missing", () => {
		expect(() => turnstileConfig({ TURNSTILE_SECRET: "secret" })).toThrow(
			"Turnstile hostnames are not configured"
		);
	});

	it("throws the hostnames error when TURNSTILE_HOSTNAMES holds only blanks", () => {
		expect(() =>
			turnstileConfig({
				TURNSTILE_SECRET: "secret",
				TURNSTILE_HOSTNAMES: " , ,",
			})
		).toThrow("Turnstile hostnames are not configured");
	});
});

describe("verifyTurnstileToken", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("is Ok(true) for a passing verdict, posting the secret and token to the real siteverify host", async () => {
		const fetchMock = stubFetch(
			verdict({
				success: true,
				action: "signup",
				hostname: "example.com",
			})
		);
		const result = await verifyTurnstileToken("t", "signup", CONFIG);
		expect(result).toEqual(ok(true));
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [url, init] = fetchMock.mock.calls[0] as unknown as [
			string,
			RequestInit,
		];
		expect(url).toBe(SITEVERIFY_URL);
		expect(init.method).toBe("POST");
		const sent = new URLSearchParams(init.body as string);
		expect(sent.get("secret")).toBe("secret");
		expect(sent.get("response")).toBe("t");
	});

	it("is Ok(false) for a hostname that is not one of ours", async () => {
		stubFetch(
			verdict({
				success: true,
				action: "signup",
				hostname: "other.example.net",
			})
		);
		const result = await verifyTurnstileToken("t", "signup", CONFIG);
		expect(result).toEqual(ok(false));
	});

	it("is Ok(false) for a verdict on another action", async () => {
		stubFetch(
			verdict({
				success: true,
				action: "visitor",
				hostname: "example.com",
			})
		);
		const result = await verifyTurnstileToken("t", "signup", CONFIG);
		expect(result).toEqual(ok(false));
	});

	it("is Ok(false) for an unsuccessful verdict", async () => {
		stubFetch(
			verdict({
				success: false,
				action: "signup",
				hostname: "example.com",
			})
		);
		const result = await verifyTurnstileToken("t", "signup", CONFIG);
		expect(result).toEqual(ok(false));
	});

	it("is Ok(false) for an empty token, without a request", async () => {
		const fetchMock = stubFetch(verdict({ success: true }));
		const result = await verifyTurnstileToken("", "signup", CONFIG);
		expect(result).toEqual(ok(false));
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("is Ok(false) for a token longer than 2048 characters, without a request", async () => {
		const fetchMock = stubFetch(verdict({ success: true }));
		const result = await verifyTurnstileToken(
			"x".repeat(2049),
			"signup",
			CONFIG
		);
		expect(result).toEqual(ok(false));
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("sends a token of exactly 2048 characters", async () => {
		const fetchMock = stubFetch(
			verdict({
				success: true,
				action: "signup",
				hostname: "example.com",
			})
		);
		await verifyTurnstileToken("x".repeat(2048), "signup", CONFIG);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it.each([
		["a network failure", () => Promise.reject(new Error("down"))],
		[
			"a non-2xx response",
			() => Promise.resolve(new Response("", { status: 503 })),
		],
		["a non-JSON body", () => Promise.resolve(new Response("<html>"))],
		["a JSON body that is not an object", verdict(null)],
	])("is Err(CaptchaUnavailable) on %s", async (_name, response) => {
		stubFetch(response);
		const result = await verifyTurnstileToken("t", "signup", CONFIG);
		expect(result.isErr() && result.error.type).toBe("CaptchaUnavailable");
	});

	it("is Err(CaptchaUnavailable) on a timeout, and the request carries the 10 second limit", async () => {
		const signal = new AbortController().signal;
		const timeout = vi
			.spyOn(AbortSignal, "timeout")
			.mockReturnValue(signal);
		const fetchMock = stubFetch(() =>
			Promise.reject(
				new DOMException("The operation timed out.", "TimeoutError")
			)
		);
		const result = await verifyTurnstileToken("t", "signup", CONFIG);
		expect(result.isErr() && result.error.type).toBe("CaptchaUnavailable");
		expect(timeout).toHaveBeenCalledWith(10_000);
		const [, init] = fetchMock.mock.calls[0] as unknown as [
			string,
			RequestInit,
		];
		expect(init.signal).toBe(signal);
	});
});

function loggedLines(spy: { mock: { calls: unknown[][] } }): string[] {
	return spy.mock.calls.map((call) => String(call[0]));
}

function detailOf(line: string): Record<string, unknown> {
	return JSON.parse(line.slice(line.indexOf("{"))) as Record<string, unknown>;
}

describe("verifyTurnstileToken refusal logs", () => {
	const SECRET = "SECRET-VALUE-5678";
	const TOKEN = "TOKEN-VALUE-1234";
	const SECRET_CONFIG = { secret: SECRET, hostnames: HOSTNAMES };

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("warns with the status and error codes of a wrong secret, and refuses as unavailable", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		stubFetch(() =>
			Promise.resolve(
				Response.json(
					{ success: false, "error-codes": ["invalid-input-secret"] },
					{ status: 400 }
				)
			)
		);
		const result = await verifyTurnstileToken(
			TOKEN,
			"signup",
			SECRET_CONFIG
		);
		expect(result).toEqual(err({ type: "CaptchaUnavailable" }));
		expect(loggedLines(warn)).toHaveLength(1);
		expect(detailOf(loggedLines(warn)[0])).toEqual({
			status: 400,
			"error-codes": ["invalid-input-secret"],
		});
	});

	it("logs a non-2xx answer without a body at the status alone", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		stubFetch(() => Promise.resolve(new Response("", { status: 503 })));
		await verifyTurnstileToken(TOKEN, "signup", CONFIG);
		expect(detailOf(loggedLines(warn)[0])).toEqual({
			status: 503,
			"error-codes": [],
		});
	});

	it.each([
		[
			"no answer",
			() => Promise.reject(new Error(`down ${TOKEN}`)),
			{ reason: "unreachable" },
		],
		[
			"an unreadable answer",
			() => Promise.resolve(new Response("<html>")),
			{ status: 200, reason: "unreadable" },
		],
	])("warns with a fixed reason on %s", async (_name, response, detail) => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		stubFetch(response);
		await verifyTurnstileToken(TOKEN, "signup", CONFIG);
		expect(loggedLines(warn)).toHaveLength(1);
		expect(detailOf(loggedLines(warn)[0])).toEqual(detail);
	});

	it("logs an ordinary refusal at log, not warn", async () => {
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		stubFetch(
			verdict({ success: false, "error-codes": ["timeout-or-duplicate"] })
		);
		const result = await verifyTurnstileToken(TOKEN, "signup", CONFIG);
		expect(result).toEqual(ok(false));
		expect(warn).not.toHaveBeenCalled();
		expect(detailOf(loggedLines(log)[0])).toEqual({
			"error-codes": ["timeout-or-duplicate"],
		});
	});

	it("warns with the field that mismatched when the action is wrong", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		stubFetch(
			verdict({
				success: true,
				action: "visitor",
				hostname: "example.com",
			})
		);
		const result = await verifyTurnstileToken(TOKEN, "signup", CONFIG);
		expect(result).toEqual(ok(false));
		expect(detailOf(loggedLines(warn)[0])).toEqual({
			"error-codes": [],
			field: "action",
			hostname: "example.com",
		});
	});

	it("cuts a mismatched hostname to 253 characters", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const longHostname = "a".repeat(300);
		stubFetch(
			verdict({ success: true, action: "signup", hostname: longHostname })
		);
		await verifyTurnstileToken(TOKEN, "signup", CONFIG);
		const detail = detailOf(loggedLines(warn)[0]);
		expect(detail.field).toBe("hostname");
		expect(detail.hostname).toBe("a".repeat(253));
	});

	it("keeps at most five error codes, each at most 64 characters", async () => {
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		const codes = Array.from({ length: 7 }, () => "c".repeat(100));
		stubFetch(verdict({ success: false, "error-codes": codes }));
		await verifyTurnstileToken(TOKEN, "signup", CONFIG);
		const detail = detailOf(loggedLines(log)[0]);
		const logged = detail["error-codes"] as string[];
		expect(logged).toHaveLength(5);
		expect(logged.every((code) => code.length === 64)).toBe(true);
	});

	it.each([
		[
			"a wrong secret",
			() =>
				Promise.resolve(
					Response.json(
						{
							success: false,
							"error-codes": ["invalid-input-secret"],
						},
						{ status: 400 }
					)
				),
		],
		[
			"a 503 with no body",
			() => Promise.resolve(new Response("", { status: 503 })),
		],
		["a non-JSON body", () => Promise.resolve(new Response("<html>"))],
		["a network failure", () => Promise.reject(new Error("down"))],
		[
			"a refused token",
			verdict({
				success: false,
				"error-codes": ["timeout-or-duplicate"],
			}),
		],
		[
			"an action mismatch",
			verdict({
				success: true,
				action: "visitor",
				hostname: "example.com",
			}),
		],
		[
			"a hostname mismatch",
			verdict({
				success: true,
				action: "signup",
				hostname: "other.example.net",
			}),
		],
	])("never logs the token or the secret on %s", async (_name, response) => {
		const spies = [
			vi.spyOn(console, "log").mockImplementation(() => {}),
			vi.spyOn(console, "warn").mockImplementation(() => {}),
			vi.spyOn(console, "error").mockImplementation(() => {}),
			vi.spyOn(console, "info").mockImplementation(() => {}),
		];
		stubFetch(response);
		await verifyTurnstileToken(TOKEN, "signup", SECRET_CONFIG);
		const everything = spies.flatMap((spy) => loggedLines(spy)).join("\n");
		expect(everything).not.toContain(TOKEN);
		expect(everything).not.toContain(SECRET);
	});
});
