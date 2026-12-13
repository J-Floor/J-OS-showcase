import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import {
	brokenKeychain,
	memoryKeychain,
	type Reply,
	scriptedFetch,
} from "../testSupport.ts";
import { load, type TokenStoreDeps } from "../tokenStore.ts";

import { parsePoll, runLogin } from "./login.ts";

const SITE = "https://example.convex.site";
const URL_LINE = "https://example.convex.site/cli/login/abc";
// 13:12 UTC is 14:12 in Europe/Zurich (CET, UTC+1 in December).
const EXPIRES_AT = "2026-12-12T13:12:00Z";
const NOW_MS = Date.parse("2026-12-12T13:00:00Z");
const LATE_MS = Date.parse("2026-12-12T13:13:00Z");
const NEXT_HINT = "next: jfloor (overview) · jfloor <module> --help (commands)";
const START_REPLY: Reply = {
	status: 200,
	body: {
		code: "ABCD-1234",
		pollSecret: "poll-secret",
		expiresAt: EXPIRES_AT,
		url: URL_LINE,
	},
};
const PAIRED_REPLY: Reply = {
	status: 200,
	body: {
		status: "paired",
		sessionToken: "session-token",
		person: { name: "Ada", tier: "board" },
		expiresAt: Date.parse(EXPIRES_AT),
	},
};
const PENDING_REPLY: Reply = { status: 200, body: { status: "pending" } };

function bodyText(init: RequestInit | undefined): string {
	const body = init?.body;
	return typeof body === "string" ? body : "";
}

let configDirectory: string;

beforeEach(() => {
	configDirectory = mkdtempSync(join(tmpdir(), "jfloor-login-"));
});

function harness(replies: Reply[], nowValues: number[] = [NOW_MS]) {
	const keychain = memoryKeychain();
	const http = scriptedFetch(replies);
	const printed: string[] = [];
	const errors: string[] = [];
	const store: TokenStoreDeps = { keychain, configDir: configDirectory };
	const times = [...nowValues];
	const input = {
		target: "dev" as const,
		siteUrl: SITE,
		hostname: "laptop.example.com",
		fetch: http.fetch,
		store,
		sleep: async () => {},
		now: () => times.shift() ?? LATE_MS,
		print: (line: string) => printed.push(line),
		printError: (line: string) => errors.push(line),
	};
	return { http, printed, errors, input, keychain };
}

describe("runLogin", () => {
	it("starts, waits through a pending poll, saves the token and prints the signed-in block", async () => {
		const { http, printed, errors, input, keychain } = harness(
			[START_REPLY, PENDING_REPLY, PAIRED_REPLY],
			[NOW_MS, NOW_MS]
		);
		const exit = await runLogin(input);
		expect(exit).toBe(0);
		expect(errors).toEqual([]);
		expect(printed).toEqual([
			"◆ Approve this login in your browser",
			`  ${URL_LINE}`,
			"  valid until 14:12 Zurich time · waiting…",
			"✔ Signed in as Ada (board)",
			"  session laptop.example.com · ends 12 Dec 2026, 14:12 Zurich time",
			NEXT_HINT,
		]);
		expect(keychain.values.get("dev")).toBe("session-token");
		expect(http.requests.map((request) => request.url)).toEqual([
			`${SITE}/cli/login/start`,
			`${SITE}/cli/login/poll`,
			`${SITE}/cli/login/poll`,
		]);
		expect(JSON.parse(bodyText(http.requests[0]?.init))).toEqual({
			hostname: "laptop.example.com",
		});
		expect(JSON.parse(bodyText(http.requests[1]?.init))).toEqual({
			pollSecret: "poll-secret",
		});
	});

	it("exits 1 when the login is denied and saves nothing", async () => {
		const { printed, errors, input, keychain } = harness(
			[START_REPLY, { status: 403, body: { status: "denied" } }],
			[NOW_MS, NOW_MS]
		);
		expect(await runLogin(input)).toBe(1);
		expect(errors).toEqual([
			"Login was denied in the browser. Nothing was signed in.",
		]);
		expect(printed).toHaveLength(3);
		expect(keychain.values.size).toBe(0);
	});

	it("exits 2 when the login expired", async () => {
		const { errors, input } = harness(
			[START_REPLY, { status: 410, body: { status: "expired" } }],
			[NOW_MS, NOW_MS]
		);
		expect(await runLogin(input)).toBe(2);
		expect(errors[0]).toContain("expired");
	});

	it("exits 2 locally once the login deadline passes, without polling", async () => {
		const { http, input } = harness([START_REPLY], [LATE_MS]);
		expect(await runLogin(input)).toBe(2);
		expect(http.requests).toHaveLength(1);
	});

	it("keeps waiting through a 5xx poll and a network failure, then signs in", async () => {
		const { http, input, keychain } = harness(
			[
				START_REPLY,
				{ status: 500, body: { error: "boom" } },
				{ networkError: "getaddrinfo ENOTFOUND" },
				PAIRED_REPLY,
			],
			[NOW_MS, NOW_MS, NOW_MS, NOW_MS]
		);
		expect(await runLogin(input)).toBe(0);
		expect(http.requests).toHaveLength(4);
		expect(keychain.values.get("dev")).toBe("session-token");
	});

	it("stops at the deadline when transient failures never clear", async () => {
		const { http, errors, input } = harness(
			[START_REPLY, { status: 503, body: {} }],
			[NOW_MS, LATE_MS]
		);
		expect(await runLogin(input)).toBe(2);
		expect(http.requests).toHaveLength(2);
		expect(errors[0]).toContain("expired");
	});

	it("reports the keychain fallback on stderr, not in the stdout block", async () => {
		const { printed, errors, input } = harness(
			[START_REPLY, PAIRED_REPLY],
			[NOW_MS, NOW_MS]
		);
		const exit = await runLogin({
			...input,
			store: { keychain: brokenKeychain(), configDir: configDirectory },
		});
		expect(exit).toBe(0);
		const path = join(configDirectory, "dev.json");
		expect(printed).toEqual([
			"◆ Approve this login in your browser",
			`  ${URL_LINE}`,
			"  valid until 14:12 Zurich time · waiting…",
			"✔ Signed in as Ada (board)",
			"  session laptop.example.com · ends 12 Dec 2026, 14:12 Zurich time",
			NEXT_HINT,
		]);
		expect(errors).toEqual([`Keychain unavailable (no keychain service); token saved to ${path} (readable only by you).`]);
		expect(statSync(path).mode & 0o777).toBe(0o600);
		expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({
			token: "session-token",
		});
		expect(
			await load("dev", { keychain: brokenKeychain(), configDir: configDirectory })
		).toBe("session-token");
	});

	it("exits 1 on a 429 or 503 start without saving", async () => {
		const limited = harness([
			{ status: 429, body: { error: "rate-limited" } },
		]);
		expect(await runLogin(limited.input)).toBe(1);
		const busy = harness([{ status: 503, body: { error: "busy" } }]);
		expect(await runLogin(busy.input)).toBe(1);
		expect(existsSync(join(configDirectory, "dev.json"))).toBe(false);
	});

	it("exits 5 when J-OS cannot be reached at start", async () => {
		const { input } = harness([{ networkError: "getaddrinfo ENOTFOUND" }]);
		expect(await runLogin(input)).toBe(5);
	});
});

describe("parsePoll", () => {
	it.each([
		[404, {}, "unknown"],
		[429, {}, "rate-limited"],
		[500, {}, "unavailable"],
		[503, {}, "unavailable"],
	])("maps HTTP %i to %s", (status, body, want) => {
		expect(parsePoll(status, body)._unsafeUnwrap().status).toBe(want);
	});

	it("fails on a 200 with an unrecognised body", () => {
		expect(parsePoll(200, { status: "weird" }).isErr()).toBe(true);
	});

	it("fails on a 400, which is not a transient reply", () => {
		expect(parsePoll(400, {}).isErr()).toBe(true);
	});
});
