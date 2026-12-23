import { readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseCookies } from "better-call";
import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { withAuthComponents } from "../../test-stubs/authComponents.ts";
import { installFakeEmailProvider } from "../../test-stubs/fakeEmailProvider.ts";
import { seedLogin } from "../../test-stubs/logins.ts";
import { components } from "../_generated/api";
import schema from "../schema.ts";

import { cookieSessionValueOf, tokenOf } from "./cliSessionGuard.ts";
import { CLI_USER_AGENT_PREFIX } from "./cliSpec.ts";
import { setEmailProviderForTests } from "./emailProvider.ts";

// convex-test wants module paths from convex/ (see cli/login.test.ts).
const modules = Object.fromEntries(
	Object.entries(import.meta.glob("../**/*.*s")).map(([path, load]) => [
		path.replace(/^\.\.\//, "./"),
		load,
	])
);

const SITE = "https://app.example.com";
const T0 = Date.UTC(2026, 11, 12, 9, 0, 0);
const TTL_MS = 600_000;
const TWO_DAYS_MS = 2 * 24 * 60 * 60 * 1000;
/** A well-formed session value that names no session. */
const STALE = `${"A".repeat(24)}.${"B".repeat(43)}=`;

type Backend = TestConvex<typeof schema>;

/** The fields of a package.json this test reads. */
function readPackageJson(path: string) {
	return JSON.parse(readFileSync(path, "utf8")) as {
		version: string;
		dependencies: Record<string, string>;
	};
}

beforeEach(() => {
	vi.stubEnv("SITE_URL", SITE);
	vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-at-least-32-characters-long");
	installFakeEmailProvider();
});

afterEach(() => {
	vi.unstubAllEnvs();
	setEmailProviderForTests(undefined);
});

function harness(): Backend {
	return withAuthComponents(convexTest(schema, modules));
}

/** A session row with a raw token, as the CLI login or a web sign-in would leave. */
async function sessionFor(
	backend: Backend,
	email: string,
	userAgent: string
): Promise<string> {
	const userId = await seedLogin(backend, email);
	const token = `raw-${userId}`;
	await backend.mutation(components.betterAuth.adapter.create, {
		input: {
			model: "session",
			data: {
				userId,
				token,
				expiresAt: Date.now() + TTL_MS,
				createdAt: T0 - TWO_DAYS_MS,
				updatedAt: T0 - TWO_DAYS_MS,
				userAgent,
			},
		},
	});
	return token;
}

/**
 * The signed session value Better Auth sends back on get-session. The bearer
 * route answers with it in `Set-Cookie`; the first pair of that cookie, read
 * with better-call's `parseCookies`, is the value a browser would carry.
 */
async function signedValueOf(backend: Backend, raw: string): Promise<string> {
	const response = await backend.fetch("/api/auth/get-session", {
		headers: { Authorization: `Bearer ${raw}` },
	});
	const name = await sessionCookieName(backend);
	const pair = response.headers
		.getSetCookie()
		.map((line) => line.split(";")[0] ?? "")
		.find((line) => line.startsWith(`${name}=`));
	const signed = parseCookies(pair ?? "").get(name);
	expect(signed).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9+/]{43}=$/);
	return signed!;
}

async function sessionCookieName(backend: Backend): Promise<string> {
	return backend.run(async (context) => {
		const { createAuth } = await import("../auth.ts");
		const auth = await createAuth(context).$context;
		return auth.authCookies.sessionToken.name;
	});
}

function updateUser(backend: Backend, headers: Record<string, string>) {
	return backend.fetch("/api/auth/update-user", {
		method: "POST",
		headers: { ...headers, "Content-Type": "application/json" },
		body: JSON.stringify({ name: "Changed" }),
	});
}

describe("the CLI session guard reads carriers as the library does", () => {
	it.each([
		["Cookie", (pair: string) => ({ Cookie: pair })],
		[
			"Better-Auth-Cookie",
			(pair: string) => ({ "Better-Auth-Cookie": pair }),
		],
	])(
		"refuses a CLI session sent in %s, plain, unbalanced and quoted",
		async (header, headersOf) => {
			const backend = harness();
			const raw = await sessionFor(
				backend,
				"cli@example.com",
				`${CLI_USER_AGENT_PREFIX}laptop`
			);
			const signed = await signedValueOf(backend, raw);
			const name = await sessionCookieName(backend);
			const pairs = [
				`${name}=${signed}`,
				`${name}="${signed}x`,
				`${name}="${signed}"`,
				`${name}=${encodeURIComponent(signed)}`,
			];
			for (const pair of pairs) {
				const response = await updateUser(backend, headersOf(pair));
				expect(response.status, `${header}: ${pair.slice(0, 40)}`).toBe(
					403
				);
			}
		}
	);

	it("refuses a CLI session sent as a signed bearer", async () => {
		const backend = harness();
		const raw = await sessionFor(
			backend,
			"cli@example.com",
			`${CLI_USER_AGENT_PREFIX}laptop`
		);
		const signed = await signedValueOf(backend, raw);
		const response = await updateUser(backend, {
			Authorization: `Bearer ${signed}`,
		});
		expect(response.status).toBe(403);
	});

	it("refuses a CLI session whose unbalanced Cookie sits beside a Better-Auth-Cookie header", async () => {
		const backend = harness();
		const raw = await sessionFor(
			backend,
			"cli@example.com",
			`${CLI_USER_AGENT_PREFIX}laptop`
		);
		const signed = await signedValueOf(backend, raw);
		const name = await sessionCookieName(backend);
		const response = await updateUser(backend, {
			Cookie: `${name}="${signed}`,
			"Better-Auth-Cookie": ";x",
		});
		expect(response.status).toBe(403);
	});

	it.each([
		["a bare token with a bad signature", (raw: string) => `${raw}.bad`],
		[
			"a signed value with trailing junk",
			(raw: string) => `${raw}.${"B".repeat(43)}=!`,
		],
	])("fails closed on %s", async (_kind, valueOf) => {
		const backend = harness();
		const raw = await sessionFor(backend, "web@example.com", "Mozilla/5.0");
		const name = await sessionCookieName(backend);
		const response = await updateUser(backend, {
			Cookie: `${name}=${valueOf(raw)}`,
		});
		expect(response.status).toBe(403);
	});

	it("allows a web session's real cookie on update-user", async () => {
		const backend = harness();
		const raw = await sessionFor(backend, "web@example.com", "Mozilla/5.0");
		const signed = await signedValueOf(backend, raw);
		const name = await sessionCookieName(backend);
		const response = await updateUser(backend, {
			Cookie: `${name}=${signed}`,
		});
		expect(response.status).toBe(200);
	});

	it("lets a CLI session sign itself out, which ends it", async () => {
		const backend = harness();
		const raw = await sessionFor(
			backend,
			"cli@example.com",
			`${CLI_USER_AGENT_PREFIX}laptop`
		);
		const response = await backend.fetch("/api/auth/sign-out", {
			method: "POST",
			headers: {
				Authorization: `Bearer ${raw}`,
				"Content-Type": "application/json",
			},
			body: "{}",
		});
		expect(response.status).toBe(200);
		const left: unknown = await backend.run((context) =>
			context.runQuery(components.betterAuth.adapter.findOne, {
				model: "session",
				where: [{ field: "token", value: raw }],
			})
		);
		expect(left).toBeNull();
	});

	it("refuses a CLI session on a path that needs no session", async () => {
		const backend = harness();
		const raw = await sessionFor(
			backend,
			"cli@example.com",
			`${CLI_USER_AGENT_PREFIX}laptop`
		);
		const response = await backend.fetch("/api/auth/sign-in/magic-link", {
			method: "POST",
			headers: {
				Authorization: `Bearer ${raw}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ email: "cli@example.com" }),
		});
		expect(response.status).toBe(403);
	});

	it("lets a stale, well-formed web cookie reach the magic-link sign-in", async () => {
		const backend = harness();
		const name = await sessionCookieName(backend);
		const response = await backend.fetch("/api/auth/sign-in/magic-link", {
			method: "POST",
			headers: {
				Cookie: `${name}=${STALE}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ email: "stale@example.com" }),
		});
		expect(response.status).not.toBe(403);
	});

	it("pins the guard's extraction to the library's parse and signed split", () => {
		const name = "session_token";
		const signed = STALE;
		const inputs = [
			`a=1; ${name}=${signed}`,
			`${name}="${signed}x`,
			`${name}="${signed}"`,
			`${name}=${encodeURIComponent(signed)}`,
			`${name}=first; ${name}=second`,
			`other=1`,
			`${name}=`,
			`${name}=abc.def.ghi`,
		];
		for (const header of inputs) {
			const value = parseCookies(header).get(name);
			const libraryToken =
				value === undefined || value === ""
					? undefined
					: value.slice(
							0,
							Math.max(value.lastIndexOf("."), 0) || value.length
						);
			const guardValue = cookieSessionValueOf(header, name);
			expect(guardValue, header).toBe(value === "" ? undefined : value);
			expect(
				guardValue === undefined ? undefined : tokenOf(guardValue),
				header
			).toBe(libraryToken);
		}
	});
});

describe("better-call version", () => {
	it("apps/web's better-call is the exact version better-auth declares", () => {
		const here = dirname(fileURLToPath(import.meta.url));
		const webModules = join(here, "..", "..", "node_modules");
		const declared = readPackageJson(
			join(webModules, "better-auth", "package.json")
		).dependencies["better-call"];
		const installed = readPackageJson(
			join(webModules, "better-call", "package.json")
		).version;
		const betterAuthLoads = join(
			realpathSync(join(webModules, "better-auth")),
			"..",
			"better-call",
			"package.json"
		);
		const loadedByBetterAuth = readPackageJson(betterAuthLoads).version;
		const message =
			"better-call must match the version better-auth declares. Bump both together: the better-call pin in apps/web/package.json and better-auth's dependency.";
		expect(installed, message).toBe(declared);
		expect(loadedByBetterAuth, message).toBe(declared);
	});
});
