import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { withAuthComponents } from "../../test-stubs/authComponents.ts";
import { installFakeEmailProvider } from "../../test-stubs/fakeEmailProvider.ts";
import { seedLogin } from "../../test-stubs/logins.ts";
import { runAndCollectLogs } from "../../test-stubs/runAndCollectLogs.ts";
import { scheduledJobs } from "../../test-stubs/scheduledJobs.ts";
import { someoneIn } from "../../test-stubs/someoneIn.ts";
import { api, components, internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { convexJwtPayload, createAuth } from "../auth.ts";
import { loginStateOf } from "../lib/cliLoginState.ts";
import { sendEmail } from "../lib/email.ts";
import { setEmailProviderForTests } from "../lib/emailProvider.ts";
import { hashPairingSecret } from "../lib/pairing/secrets.ts";
import schema from "../schema.ts";

import { rdapLookup } from "./loginInternal.ts";

vi.mock("../lib/email.ts", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../lib/email.ts")>();
	return { ...actual, sendEmail: vi.fn(actual.sendEmail) };
});
vi.mock("../auth.ts", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../auth.ts")>();
	return { ...actual, createAuth: vi.fn(actual.createAuth) };
});

// convex-test wants module paths from convex/. The glob from this folder
// reaches the rest of convex/ (as "../x.ts") and this folder (as "./x.ts").
const modules = {
	...Object.fromEntries(
		Object.entries(import.meta.glob("../**/*.*s")).map(([path, load]) => [
			path.replace(/^\.\.\//, "./"),
			load,
		])
	),
	...Object.fromEntries(
		Object.entries(import.meta.glob("./*.*s")).map(([path, load]) => [
			path.replace(/^\.\//, "./cli/"),
			load,
		])
	),
};

const SITE = "https://app.example.com";
const HOSTNAME = "laptop.example.com";
const IP = "203.0.113.7";
const TTL_MS = 600_000;
const T0 = Date.UTC(2026, 11, 12, 9, 0, 0);

type Backend = TestConvex<typeof schema>;

/** The URL a fetch input names. */
function urlOf(input: RequestInfo | URL): string {
	if (typeof input === "string") return input;
	if (input instanceof URL) return input.href;
	return input.url;
}

/** A backend with the auth and rate-limit components registered, as a sign-in needs. */
function harness(): Backend {
	return withAuthComponents(convexTest(schema, modules));
}

beforeEach(() => {
	vi.stubEnv("SITE_URL", SITE);
	vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-at-least-32-characters-long");
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	setEmailProviderForTests(undefined);
});

async function seedPerson(
	backend: Backend,
	email: string,
	tier: "member" | "board" | "admin"
) {
	// The person's login is a real row in the auth component, so a session minted for them resolves.
	const authUserId = await seedLogin(backend, email);
	await backend.run((context) =>
		context.db.insert("people", {
			email,
			firstName: "Test",
			lastName: "Person",
			tier,
			stage: "active",
			stageSince: T0,
			authUserId,
		})
	);
	return backend.withIdentity({ email, subject: authUserId });
}

function asCli(backend: Backend, email: string, sessionId = "cli-session") {
	return backend.withIdentity({ email, client: "cli", sessionId });
}

async function startLogin(
	backend: Backend,
	hostname: string = HOSTNAME,
	headers: Record<string, string> = {}
) {
	const response = await backend.fetch("/cli/login/start", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"cf-connecting-ip": IP,
			"cf-ipcountry": "FR",
			...headers,
		},
		body: JSON.stringify({ hostname }),
	});
	return response;
}

async function startAndRead(backend: Backend) {
	const response = await startLogin(backend);
	expect(response.status).toBe(200);
	return (await response.json()) as {
		code: string;
		pollSecret: string;
		expiresAt: number;
		url: string;
	};
}

function poll(backend: Backend, pollSecret: string) {
	return backend.fetch("/cli/login/poll", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ pollSecret }),
	});
}

function rows(backend: Backend) {
	return backend.run((context) => context.db.query("cliLogins").collect());
}

async function personIdOf(backend: Backend, email: string) {
	const person = await backend.run((context) =>
		context.db
			.query("people")
			.filter((query) => query.eq(query.field("email"), email))
			.unique()
	);
	return person!._id;
}

/** Signs a CLI in as the board member: start, approve, poll. Returns the session token and id. */
async function pairedCli(backend: Backend) {
	const board = await seedPerson(backend, "board@example.com", "board");
	const { code, pollSecret } = await startAndRead(backend);
	await board.mutation(api.cli.login.decide, { code, decision: "approve" });
	const response = await poll(backend, pollSecret);
	const paired = (await response.json()) as { sessionToken: string };
	const [row] = await rows(backend);
	return { sessionToken: paired.sessionToken, sessionId: row.sessionId! };
}

/** A web session for a fresh login, with the token a browser would carry. */
async function webSessionToken(backend: Backend, email: string) {
	const userId = await seedLogin(backend, email);
	const token = `web-${userId}`;
	await backend.mutation(components.betterAuth.adapter.create, {
		input: {
			model: "session",
			data: {
				userId,
				token,
				expiresAt: Date.now() + TTL_MS,
				createdAt: T0,
				updatedAt: T0,
				userAgent: "Mozilla/5.0",
			},
		},
	});
	return token;
}

async function sessionCookieName(backend: Backend): Promise<string> {
	return backend.run(async (context) => {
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

describe("cli login start", () => {
	it("stores only hashes, the hostname, the caller's IP and country, and returns the login url", async () => {
		const backend = harness();
		const body = await startAndRead(backend);
		expect(body.url).toBe(`${SITE}/cli/login?code=${body.code}`);
		const [row] = await rows(backend);
		expect(row).toMatchObject({
			codeHash: await hashPairingSecret(body.code),
			pollSecretHash: await hashPairingSecret(body.pollSecret),
			hostname: HOSTNAME,
			ip: IP,
			country: "FR",
			expiresAt: body.expiresAt,
		});
		expect(JSON.stringify(row)).not.toContain(body.code);
		expect(JSON.stringify(row)).not.toContain(body.pollSecret);
	});

	it("refuses a malformed hostname without storing anything", async () => {
		const backend = harness();
		const response = await startLogin(backend, "bad host name");
		expect(response.status).toBe(400);
		expect(await rows(backend)).toEqual([]);
	});

	it("is rate limited per caller IP", async () => {
		const backend = harness();
		for (let index = 0; index < 20; index += 1) {
			const response = await startLogin(backend);
			expect(response.status).toBe(200);
		}
		const limited = await startLogin(backend);
		expect(limited.status).toBe(429);
	});

	it("answers the whereami country from the header, to the site origin only", async () => {
		const backend = harness();
		const response = await backend.fetch("/cli/login/whereami", {
			headers: { "cf-ipcountry": "CH" },
		});
		expect(response.status).toBe(200);
		expect(response.headers.get("Access-Control-Allow-Origin")).toBe(SITE);
		expect(await response.json()).toEqual({ country: "CH" });
		const bare = await backend.fetch("/cli/login/whereami");
		expect(await bare.json()).toEqual({ country: null });
	});
});

describe("cli login decide and forPage", () => {
	it("decide refuses a member", async () => {
		const backend = harness();
		const member = await seedPerson(
			backend,
			"member@example.com",
			"member"
		);
		const { code } = await startAndRead(backend);
		await expect(
			member.mutation(api.cli.login.decide, { code, decision: "approve" })
		).rejects.toThrow();
	});

	it("decide refuses a CLI caller even when it is a board member", async () => {
		const backend = harness();
		await seedPerson(backend, "board@example.com", "board");
		const { code } = await startAndRead(backend);
		await expect(
			asCli(backend, "board@example.com").mutation(api.cli.login.decide, {
				code,
				decision: "approve",
			})
		).rejects.toThrow();
	});

	it("forPage reports the pending request, then approved, then used once the CLI collects it", async () => {
		const backend = harness();
		const board = await seedPerson(backend, "board@example.com", "board");
		const { code } = await startAndRead(backend);
		const before = await board.query(api.cli.login.forPage, { code });
		expect(before).toMatchObject({
			state: "pending",
			hostname: HOSTNAME,
			ip: IP,
			country: "FR",
		});
		await board.mutation(api.cli.login.decide, {
			code,
			decision: "approve",
		});
		expect(
			await board.query(api.cli.login.forPage, { code })
		).toMatchObject({
			state: "approved",
		});
		expect(
			await board.query(api.cli.login.forPage, { code: "not-a-code" })
		).toMatchObject({ state: "unknown", hostname: null });
	});

	it("decide answers approved on approve, and the state of an already-decided row", async () => {
		const backend = harness();
		const board = await seedPerson(backend, "board@example.com", "board");
		const { code, pollSecret } = await startAndRead(backend);
		const approve = { code, decision: "approve" } as const;
		expect(await board.mutation(api.cli.login.decide, approve)).toEqual({
			state: "approved",
		});
		expect(await board.mutation(api.cli.login.decide, approve)).toEqual({
			state: "approved",
		});
		expect(
			await board.mutation(api.cli.login.decide, {
				code,
				decision: "deny",
			})
		).toEqual({ state: "approved" });
		await poll(backend, pollSecret);
		expect(await board.mutation(api.cli.login.decide, approve)).toEqual({
			state: "used",
		});
		expect(
			await board.query(api.cli.login.forPage, { code })
		).toMatchObject({ state: "used" });
	});

	it("decide answers denied and expired for rows that were decided that way", async () => {
		const backend = harness();
		const board = await seedPerson(backend, "board@example.com", "board");
		const denied = await startAndRead(backend);
		expect(
			await board.mutation(api.cli.login.decide, {
				code: denied.code,
				decision: "deny",
			})
		).toEqual({ state: "denied" });
		expect(
			await board.mutation(api.cli.login.decide, {
				code: denied.code,
				decision: "approve",
			})
		).toEqual({ state: "denied" });
		const expired = await startAndRead(backend);
		const allRows = await rows(backend);
		const expiredRow = allRows.find(
			(row) => row.denied !== true && row.approvedBy === undefined
		);
		await backend.run((context) =>
			context.db.patch(expiredRow!._id, { expiresAt: 1 })
		);
		expect(
			await board.mutation(api.cli.login.decide, {
				code: expired.code,
				decision: "approve",
			})
		).toEqual({ state: "expired" });
	});

	it("forPage refuses a CLI caller", async () => {
		const backend = harness();
		await seedPerson(backend, "board@example.com", "board");
		const { code } = await startAndRead(backend);
		await expect(
			asCli(backend, "board@example.com").query(api.cli.login.forPage, {
				code,
			})
		).rejects.toThrow();
	});
});

describe("cli login poll", () => {
	it("pending, then approved and paired once, then unknown; the session carries the CLI mark", async () => {
		const backend = harness();
		const board = await seedPerson(backend, "board@example.com", "board");
		const { code, pollSecret } = await startAndRead(backend);

		const pendingResponse = await poll(backend, pollSecret);
		const waiting = (await pendingResponse.json()) as { status: string };
		expect(waiting.status).toBe("pending");
		await board.mutation(api.cli.login.decide, {
			code,
			decision: "approve",
		});

		const first = await poll(backend, pollSecret);
		expect(first.status).toBe(200);
		const paired = (await first.json()) as {
			status: string;
			sessionToken: string;
			person: { name: string; tier: string };
			expiresAt: number;
		};
		expect(paired).toMatchObject({
			status: "paired",
			person: { name: "Test Person", tier: "board" },
		});
		expect(typeof paired.sessionToken).toBe("string");
		expect(paired.expiresAt).toBeGreaterThan(Date.now());

		const session: unknown = await backend.run((context) =>
			context.runQuery(components.betterAuth.adapter.findOne, {
				model: "session",
				where: [{ field: "token", value: paired.sessionToken }],
			})
		);
		expect(session).toMatchObject({ userAgent: "jfloor-cli/" + HOSTNAME });

		const second = await poll(backend, pollSecret);
		expect(second.status).toBe(404);
		expect(await second.json()).toEqual({ status: "unknown" });
	});

	it("a denied login answers 403 and mints no session", async () => {
		const backend = harness();
		const board = await seedPerson(backend, "board@example.com", "board");
		const { code, pollSecret } = await startAndRead(backend);
		await board.mutation(api.cli.login.decide, { code, decision: "deny" });
		const response = await poll(backend, pollSecret);
		expect(response.status).toBe(403);
		expect(await response.json()).toEqual({ status: "denied" });
		const sessions: unknown = await backend.run((context) =>
			context.runQuery(components.betterAuth.adapter.findMany, {
				model: "session",
				paginationOpts: { cursor: null, numItems: 10 },
			})
		);
		expect((sessions as { page: unknown[] }).page).toEqual([]);
		const [row] = await rows(backend);
		expect(row.deniedBy).toEqual(
			await personIdOf(backend, "board@example.com")
		);
	});

	it.each(["board", "admin"] as const)(
		"a login approved by a %s, then that approver demoted, is refused and mints no session",
		async (tier) => {
			const backend = harness();
			const approver = await seedPerson(
				backend,
				"board@example.com",
				tier
			);
			const { code, pollSecret } = await startAndRead(backend);
			await approver.mutation(api.cli.login.decide, {
				code,
				decision: "approve",
			});
			const personId = await personIdOf(backend, "board@example.com");
			await backend.run((context) =>
				context.db.patch(personId, { tier: "member" })
			);
			const response = await poll(backend, pollSecret);
			expect(response.status).toBe(403);
			expect(await response.json()).toEqual({ status: "denied" });
			const sessions: unknown = await backend.run((context) =>
				context.runQuery(components.betterAuth.adapter.findMany, {
					model: "session",
					paginationOpts: { cursor: null, numItems: 10 },
				})
			);
			expect((sessions as { page: unknown[] }).page).toEqual([]);
		}
	);

	it("a login approved by an admin mints a session while the admin stays admin", async () => {
		const backend = harness();
		const admin = await seedPerson(backend, "board@example.com", "admin");
		const { code, pollSecret } = await startAndRead(backend);
		await admin.mutation(api.cli.login.decide, {
			code,
			decision: "approve",
		});
		const response = await poll(backend, pollSecret);
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			person: { tier: "admin" },
		});
	});

	it("an expired login answers 410 and cannot be approved", async () => {
		const backend = harness();
		const board = await seedPerson(backend, "board@example.com", "board");
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(T0);
		const { code, pollSecret } = await startAndRead(backend);
		vi.setSystemTime(T0 + TTL_MS + 1);
		const response = await poll(backend, pollSecret);
		expect(response.status).toBe(410);
		expect(await response.json()).toEqual({ status: "expired" });
		expect(
			await board.mutation(api.cli.login.decide, {
				code,
				decision: "approve",
			})
		).toEqual({ state: "expired" });
	});

	it("the approved poll sends one critical login email to the approver", async () => {
		const backend = harness();
		const provider = installFakeEmailProvider();
		const board = await seedPerson(backend, "board@example.com", "board");
		const { code, pollSecret } = await startAndRead(backend);
		await board.mutation(api.cli.login.decide, {
			code,
			decision: "approve",
		});
		const approved = await poll(backend, pollSecret);
		expect(approved.status).toBe(200);
		const [row] = await rows(backend);
		expect(row.sessionId).toEqual(expect.any(String));
		expect(row.ip).toBeUndefined();
		const scheduled = await backend.run((context) =>
			context.db.system.query("_scheduled_functions").collect()
		);
		expect(
			scheduled.some((job) => job.name.includes("sendLoginEmail"))
		).toBe(true);
		await backend.action(internal.cli.loginInternal.sendLoginEmail, {
			id: row._id,
			at: T0,
		});
		expect(sendEmail).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({
				to: "board@example.com",
				priority: "critical",
			})
		);
		expect(provider.sent[0]?.subject).toBe("A CLI signed in as you");
	});

	it("a lookup that fails leaves the network unset", async () => {
		const backend = harness();
		await startAndRead(backend);
		const [row] = await rows(backend);
		const realFetch = globalThis.fetch;
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
				if (urlOf(input).startsWith("https://rdap.org/"))
					throw new Error("network down");
				return realFetch(input, init);
			})
		);
		await backend.action(internal.cli.loginInternal.lookupNetwork, {
			id: row._id,
		});
		const [after] = await rows(backend);
		expect(after.network).toBeUndefined();
	});

	it("the RDAP lookup stores the network name it returns", async () => {
		const backend = harness();
		await startAndRead(backend);
		const [row] = await rows(backend);
		const realFetch = globalThis.fetch;
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
				if (urlOf(input) === `https://rdap.org/ip/${IP}`)
					return new Response(
						JSON.stringify({ name: "EXAMPLE-NET" })
					);
				return realFetch(input, init);
			})
		);
		await backend.action(internal.cli.loginInternal.lookupNetwork, {
			id: row._id,
		});
		const [after] = await rows(backend);
		expect(after.network).toBe("EXAMPLE-NET");
	});
});

/** Signs a CLI in from a hostname as the board member: start, approve, poll. Returns the session token. */
async function pairedFrom(
	backend: Backend,
	board: Awaited<ReturnType<typeof seedPerson>>,
	hostname: string
) {
	const response = await startLogin(backend, hostname);
	const { code, pollSecret } = (await response.json()) as {
		code: string;
		pollSecret: string;
	};
	await board.mutation(api.cli.login.decide, { code, decision: "approve" });
	const polled = await poll(backend, pollSecret);
	const paired = (await polled.json()) as { sessionToken: string };
	return paired.sessionToken;
}

async function sessionByToken(
	backend: Backend,
	token: string
): Promise<unknown> {
	return backend.run((context) =>
		context.runQuery(components.betterAuth.adapter.findOne, {
			model: "session",
			where: [{ field: "token", value: token }],
		})
	);
}

describe("one CLI session per machine", () => {
	it("a second sign-in from the same hostname ends the first session; another host's and a web session stay", async () => {
		const backend = harness();
		const board = await seedPerson(backend, "board@example.com", "board");
		const boardRow = await personRowOf(backend, "board@example.com");
		const boardUserId = boardRow.authUserId!;
		const webToken = `web-${boardUserId}`;
		await backend.mutation(components.betterAuth.adapter.create, {
			input: {
				model: "session",
				data: {
					userId: boardUserId,
					token: webToken,
					expiresAt: Date.now() + TTL_MS,
					createdAt: T0,
					updatedAt: T0,
					userAgent: "Mozilla/5.0",
				},
			},
		});
		const firstToken = await pairedFrom(backend, board, HOSTNAME);
		const otherHostToken = await pairedFrom(
			backend,
			board,
			"desktop.example.com"
		);

		const secondToken = await pairedFrom(backend, board, HOSTNAME);

		expect(await sessionByToken(backend, firstToken)).toBeNull();
		expect(await sessionByToken(backend, secondToken)).toMatchObject({
			userAgent: "jfloor-cli/" + HOSTNAME,
		});
		expect(await sessionByToken(backend, otherHostToken)).toMatchObject({
			userAgent: "jfloor-cli/desktop.example.com",
		});
		expect(await sessionByToken(backend, webToken)).toMatchObject({
			userAgent: "Mozilla/5.0",
		});
	});

	it("a sign-in from the same hostname for another person leaves that person's session alone", async () => {
		const backend = harness();
		const board = await seedPerson(backend, "board@example.com", "board");
		const admin = await seedPerson(backend, "admin@example.com", "admin");
		const adminToken = await pairedFrom(backend, admin, HOSTNAME);

		await pairedFrom(backend, board, HOSTNAME);

		expect(await sessionByToken(backend, adminToken)).toMatchObject({
			userAgent: "jfloor-cli/" + HOSTNAME,
		});
	});
});

async function personRowOf(backend: Backend, email: string) {
	const row = await backend.run((context) =>
		context.db
			.query("people")
			.filter((query) => query.eq(query.field("email"), email))
			.unique()
	);
	return row!;
}

describe("CLI-marked sessions", () => {
	it("convexJwtPayload marks a CLI session client cli and any other client web", () => {
		const user = {
			id: "u1",
			email: "a@example.com",
			image: null,
			name: "A",
		};
		expect(
			convexJwtPayload({
				user,
				session: { userAgent: "jfloor-cli/laptop" },
			})
		).toMatchObject({ client: "cli", email: "a@example.com", name: "A" });
		expect(
			convexJwtPayload({
				user,
				session: { userAgent: "Mozilla/5.0" },
			})
		).toMatchObject({ client: "web" });
		expect(
			convexJwtPayload({ user, session: { userAgent: null } })
		).toMatchObject({ client: "web" });
		expect(
			convexJwtPayload({ user, session: { userAgent: null } })
		).not.toHaveProperty("id");
	});

	it.each([
		["Bearer", (token: string) => ({ Authorization: `Bearer ${token}` })],
		[
			"lowercase scheme",
			(token: string) => ({ Authorization: `bearer ${token}` }),
		],
		[
			"two spaces",
			(token: string) => ({ Authorization: `Bearer  ${token}` }),
		],
		[
			"percent-encoded signed token",
			(token: string) => ({ Authorization: `Bearer ${token}%2Eabc` }),
		],
	])(
		"refuses a CLI session on update-user via %s",
		async (_name, headersOf) => {
			const backend = harness();
			const { sessionToken } = await pairedCli(backend);
			const refused = await updateUser(backend, headersOf(sessionToken));
			expect(refused.status).toBe(403);
		}
	);

	it("refuses a CLI session on update-user via the session cookie and Better-Auth-Cookie", async () => {
		const backend = harness();
		const { sessionToken } = await pairedCli(backend);
		const name = await sessionCookieName(backend);
		const signed = `${sessionToken}.signature`;
		const cookie = `${name}=${encodeURIComponent(signed)}`;
		const viaCookie = await updateUser(backend, { Cookie: cookie });
		expect(viaCookie.status).toBe(403);
		const viaBetterAuthCookie = await updateUser(backend, {
			"Better-Auth-Cookie": cookie,
		});
		expect(viaBetterAuthCookie.status).toBe(403);
	});

	it("lets a CLI session reach get-session and mint its JWT from convex/token", async () => {
		const backend = harness();
		const { sessionToken } = await pairedCli(backend);
		const headers = { Authorization: `Bearer ${sessionToken}` };
		const session = await backend.fetch("/api/auth/get-session", {
			headers,
		});
		expect(session.status).toBe(200);
		const token = await backend.fetch("/api/auth/convex/token", {
			headers,
		});
		expect(token.status).toBe(200);
		const body: unknown = await token.json();
		expect(body).toEqual({ token: expect.any(String) as string });
	});

	it("lets a web session update its user", async () => {
		const backend = harness();
		const webToken = await webSessionToken(backend, "web@example.com");
		const response = await updateUser(backend, {
			Authorization: `Bearer ${webToken}`,
		});
		expect(response.status).toBe(200);
	});

	it("two polls racing for one approval mint exactly one session", async () => {
		const backend = harness();
		const board = await seedPerson(backend, "board@example.com", "board");
		const { code, pollSecret } = await startAndRead(backend);
		await board.mutation(api.cli.login.decide, {
			code,
			decision: "approve",
		});
		const [first, second] = await Promise.all([
			poll(backend, pollSecret),
			poll(backend, pollSecret),
		]);
		expect(
			[first.status, second.status].sort((left, right) => left - right)
		).toEqual([200, 404]);
		const sessions = (await backend.run((context) =>
			context.runQuery(components.betterAuth.adapter.findMany, {
				model: "session",
				paginationOpts: { cursor: null, numItems: 10 },
			})
		)) as { page: unknown[] };
		expect(sessions.page).toHaveLength(1);
	});

	it("a spend after the row is spent loses and leaves the first session in place", async () => {
		const backend = harness();
		const board = await seedPerson(backend, "board@example.com", "board");
		const { code, pollSecret } = await startAndRead(backend);
		await board.mutation(api.cli.login.decide, {
			code,
			decision: "approve",
		});
		const first = await poll(backend, pollSecret);
		expect(first.status).toBe(200);
		const [row] = await rows(backend);
		const didWin = await backend.mutation(
			internal.cli.loginInternal.spend,
			{
				id: row._id,
				sessionId: "late-session",
				now: T0,
			}
		);
		expect(didWin).toBe(false);
		const [after] = await rows(backend);
		expect(after.sessionId).toBe(row.sessionId);
	});

	it.each(["demoted", "erased"] as const)(
		"a login is not spent for an approver who was %s meanwhile",
		async (change) => {
			const backend = harness();
			await approvedLogin(backend);
			const { _id: id } = await onlyRow(backend);
			const personId = await personIdOf(backend, "board@example.com");
			await backend.run((context) =>
				change === "demoted"
					? context.db.patch(personId, { tier: "member" })
					: context.db.delete(personId)
			);
			expect(
				await backend.mutation(internal.cli.loginInternal.spend, {
					id,
					sessionId: "session-1",
					now: T0,
				})
			).toBe(false);
			const after = await onlyRow(backend);
			expect(after.sessionId).toBeUndefined();
		}
	);

	it("purgeEndedSessions deletes a spent row whose session has expired, though the session row remains", async () => {
		const backend = harness();
		const { sessionId } = await pairedCli(backend);
		await backend.mutation(components.betterAuth.adapter.updateOne, {
			input: {
				model: "session",
				where: [{ field: "_id", value: sessionId }],
				update: { expiresAt: 0 },
			},
		});
		await backend.mutation(
			internal.cli.loginInternal.purgeEndedSessions,
			{}
		);
		expect(await rows(backend)).toEqual([]);
	});

	it("forgetSession deletes the spent row of a revoked session; purgeEndedSessions keeps a live one", async () => {
		const backend = harness();
		const { sessionId } = await pairedCli(backend);
		await backend.mutation(
			internal.cli.loginInternal.purgeEndedSessions,
			{}
		);
		expect(await rows(backend)).toHaveLength(1);
		await backend.mutation(components.betterAuth.adapter.deleteMany, {
			input: {
				model: "session",
				where: [{ field: "_id", value: sessionId }],
			},
			paginationOpts: { cursor: null, numItems: 10 },
		});
		await backend.mutation(
			internal.cli.loginInternal.purgeEndedSessions,
			{}
		);
		expect(await rows(backend)).toEqual([]);
	});

	it("forgetSession deletes the rows of the session it names", async () => {
		const backend = harness();
		const { sessionId } = await pairedCli(backend);
		await backend.mutation(internal.cli.loginInternal.forgetSession, {
			sessionId,
		});
		expect(await rows(backend)).toEqual([]);
	});

	it("schedules an unspent row's delete at its expiry", async () => {
		const backend = harness();
		const body = await startAndRead(backend);
		const scheduled = await backend.run((context) =>
			context.db.system.query("_scheduled_functions").collect()
		);
		expect(
			scheduled.find((job) => job.name.includes("deleteUnspent"))
				?.scheduledTime
		).toBe(body.expiresAt);
	});
});

describe("loginStateOf", () => {
	const NOW = 1_000_000;
	const base = {
		codeHash: "c",
		pollSecretHash: "p",
		hostname: "laptop",
		createdAt: NOW - 1,
		expiresAt: NOW + 1,
	} as Doc<"cliLogins">;

	it.each([
		["pending", {}, "pending"],
		["approved, not collected", { approvedBy: "p1" }, "approved"],
		[
			"approved, expired before collection",
			{ approvedBy: "p1", expiresAt: NOW },
			"expired",
		],
		[
			"collected",
			{ approvedBy: "p1", sessionId: "s1", expiresAt: NOW },
			"used",
		],
		["denied", { denied: true }, "denied"],
	] as const)("%s", (_name, fields, expected) => {
		expect(
			loginStateOf({ ...base, ...fields } as Doc<"cliLogins">, NOW)
		).toBe(expected);
	});
});

/** Stubs RDAP's answer for `IP`; other URLs reach the real fetch. */
function stubRdap(answer: Record<string, unknown>) {
	const realFetch = globalThis.fetch;
	const rdap = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
		if (urlOf(input) === `https://rdap.org/ip/${IP}`)
			return new Response(JSON.stringify(answer));
		return realFetch(input, init);
	});
	vi.stubGlobal("fetch", rdap);
	return rdap;
}

/** Asks `/cli/login/whereami` as a caller at `ip`. */
function whereamiFrom(backend: Backend, ip: string) {
	return backend.fetch("/cli/login/whereami", {
		headers: { "cf-connecting-ip": ip },
	});
}

describe("RDAP country for the machine and the viewer", () => {
	it("keeps RDAP's country on the row when the edge sent none", async () => {
		const backend = harness();
		await startLogin(backend, HOSTNAME, { "cf-ipcountry": "" });
		const [row] = await rows(backend);
		expect(row.country).toBeUndefined();
		stubRdap({ name: "EXAMPLE-NET", country: "DE" });
		await backend.action(internal.cli.loginInternal.lookupNetwork, {
			id: row._id,
		});
		const [after] = await rows(backend);
		expect(after.country).toBe("DE");
		expect(after.network).toBe("EXAMPLE-NET");
	});

	it("does not replace the edge's country with RDAP's", async () => {
		const backend = harness();
		await startAndRead(backend);
		const [row] = await rows(backend);
		stubRdap({ name: "EXAMPLE-NET", country: "DE" });
		await backend.action(internal.cli.loginInternal.lookupNetwork, {
			id: row._id,
		});
		const [after] = await rows(backend);
		expect(after.country).toBe("FR");
	});

	it("drops a malformed RDAP country", async () => {
		const backend = harness();
		await startLogin(backend, HOSTNAME, { "cf-ipcountry": "" });
		const [row] = await rows(backend);
		stubRdap({ name: "EXAMPLE-NET", country: "France" });
		await backend.action(internal.cli.loginInternal.lookupNetwork, {
			id: row._id,
		});
		const [after] = await rows(backend);
		expect(after.country).toBeUndefined();
		expect(after.network).toBe("EXAMPLE-NET");
	});

	it("whereami falls back to RDAP's country for the caller's IP", async () => {
		const backend = harness();
		stubRdap({ name: "EXAMPLE-NET", country: "DE" });
		const response = await backend.fetch("/cli/login/whereami", {
			headers: { "cf-connecting-ip": IP },
		});
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ country: "DE" });
	});

	it("whereami prefers the edge's header over RDAP", async () => {
		const backend = harness();
		const rdap = stubRdap({ name: "EXAMPLE-NET", country: "DE" });
		const response = await backend.fetch("/cli/login/whereami", {
			headers: { "cf-connecting-ip": IP, "cf-ipcountry": "CH" },
		});
		expect(await response.json()).toEqual({ country: "CH" });
		expect(rdap).not.toHaveBeenCalled();
	});

	it("whereami asks RDAP for nothing when the caller has no usable IP", async () => {
		const backend = harness();
		const rdap = stubRdap({ name: "EXAMPLE-NET", country: "DE" });
		const response = await backend.fetch("/cli/login/whereami");
		expect(await response.json()).toEqual({ country: null });
		expect(rdap).not.toHaveBeenCalled();
	});

	it("whereami limits RDAP lookups per IPv6 /64: a limited caller gets null, another /64 still gets its country", async () => {
		const backend = harness();
		const rdap = stubAnyRdap();
		for (let index = 1; index <= 60; index += 1) {
			await whereamiFrom(backend, `2001:db8:1:2::${index.toString(16)}`);
		}
		expect(rdap).toHaveBeenCalledTimes(60);
		const limited = await whereamiFrom(backend, "2001:db8:1:2:ffff::9");
		expect(limited.status).toBe(200);
		expect(await limited.json()).toEqual({ country: null });
		expect(rdap).toHaveBeenCalledTimes(60);
		const otherPrefix = await whereamiFrom(backend, "2001:db8:1:3::1");
		expect(await otherPrefix.json()).toEqual({ country: "DE" });
		expect(rdap).toHaveBeenCalledTimes(61);
	});

	it("whereami limits an IPv4 address on its own", async () => {
		const backend = harness();
		stubAnyRdap();
		for (let index = 0; index < 60; index += 1)
			await whereamiFrom(backend, "192.0.2.10");
		const limited = await whereamiFrom(backend, "192.0.2.10");
		expect(await limited.json()).toEqual({ country: null });
		const other = await whereamiFrom(backend, "192.0.2.11");
		expect(await other.json()).toEqual({ country: "DE" });
	});
});

/** RDAP answers every address with a German network. */
function stubAnyRdap() {
	const rdap = vi.fn(() =>
		Promise.resolve(
			new Response(JSON.stringify({ name: "EXAMPLE-NET", country: "DE" }))
		)
	);
	vi.stubGlobal("fetch", rdap);
	return rdap;
}

const DAY_MS = 86_400_000;

type AuthSessionRow = {
	userId: string;
	token: string;
	ipAddress: string;
	expiresAt: number;
};

/** Every session the auth component holds. */
async function authSessions(backend: Backend) {
	const { page } = (await backend.run((context) =>
		context.runQuery(components.betterAuth.adapter.findMany, {
			model: "session",
			paginationOpts: { cursor: null, numItems: 100 },
		})
	)) as { page: AuthSessionRow[] };
	return page;
}

async function onlyRow(backend: Backend) {
	const all = await rows(backend);
	expect(all).toHaveLength(1);
	return all[0];
}

/** A login the board member approved and the CLI has not collected yet. */
async function approvedLogin(backend: Backend) {
	const board = await seedPerson(backend, "board@example.com", "board");
	const started = await startAndRead(backend);
	await board.mutation(api.cli.login.decide, {
		code: started.code,
		decision: "approve",
	});
	return { board, ...started };
}

describe("who may approve, and with what", () => {
	it.each(["core", "member"] as const)(
		"a %s can neither read nor approve a login",
		async (tier) => {
			const backend = harness();
			const person = await someoneIn(tier).signsInTo(backend);
			const { code } = await startAndRead(backend);
			await expect(
				person.query(api.cli.login.forPage, { code })
			).toBeRefusedAs("Forbidden");
			await expect(
				person.mutation(api.cli.login.decide, {
					code,
					decision: "approve",
				})
			).toBeRefusedAs("Forbidden");
			const row = await onlyRow(backend);
			expect(row.approvedBy).toBeUndefined();
		}
	);

	it("the code collects nothing, and the poll secret approves nothing", async () => {
		const backend = harness();
		const { board, code } = await approvedLogin(backend);
		const collected = await poll(backend, code);
		expect(collected.status).toBe(404);
		expect(await collected.json()).toEqual({ status: "unknown" });
		expect(await authSessions(backend)).toEqual([]);

		const other = await startAndRead(backend);
		expect(
			await board.mutation(api.cli.login.decide, {
				code: other.pollSecret,
				decision: "approve",
			})
		).toEqual({ state: "unknown" });
		const waiting = await poll(backend, other.pollSecret);
		expect(await waiting.json()).toEqual({ status: "pending" });
	});

	it("an approval not collected in time signs nobody in", async () => {
		const backend = harness();
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(T0);
		const { pollSecret } = await approvedLogin(backend);
		vi.setSystemTime(T0 + TTL_MS);
		const response = await poll(backend, pollSecret);
		expect(response.status).toBe(410);
		expect(await response.json()).toEqual({ status: "expired" });
		expect(await authSessions(backend)).toEqual([]);
	});

	it.each(["erased", "without a login"] as const)(
		"an approval by a person since %s signs nobody in",
		async (change) => {
			const backend = harness();
			const { pollSecret } = await approvedLogin(backend);
			const personId = await personIdOf(backend, "board@example.com");
			await backend.run((context) =>
				change === "erased"
					? context.db.delete(personId)
					: context.db.patch(personId, { authUserId: undefined })
			);
			const response = await poll(backend, pollSecret);
			expect(response.status).toBe(404);
			expect(await response.json()).toEqual({ status: "unknown" });
			expect(await authSessions(backend)).toEqual([]);
		}
	);
});

describe("the number of open logins", () => {
	it("is capped at 20 over all callers, and an expired login frees its place", async () => {
		const backend = harness();
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(T0);
		for (let host = 1; host <= 20; host += 1) {
			const response = await startLogin(backend, HOSTNAME, {
				"cf-connecting-ip": `203.0.113.${host}`,
			});
			expect(response.status).toBe(200);
		}
		const fresh = { "cf-connecting-ip": "203.0.113.100" };
		const refused = await startLogin(backend, HOSTNAME, fresh);
		expect(refused.status).toBe(503);
		expect(await refused.json()).toEqual({ error: "busy" });
		expect(await rows(backend)).toHaveLength(20);

		vi.setSystemTime(T0 + TTL_MS);
		const admitted = await startLogin(backend, HOSTNAME, fresh);
		expect(admitted.status).toBe(200);
	});
});

describe("what a collected login hands over and leaves behind", () => {
	it("answers the token, the approver's name and tier, and the expiry, and nothing else", async () => {
		const backend = harness();
		await seedPerson(backend, "other@example.com", "board");
		const { pollSecret } = await approvedLogin(backend);
		const response = await poll(backend, pollSecret);
		const approver = await personRowOf(backend, "board@example.com");
		const [session, ...others] = await authSessions(backend);
		expect(others).toEqual([]);
		expect(session).toMatchObject({
			userId: approver.authUserId,
			ipAddress: IP,
		});
		expect(await response.json()).toEqual({
			status: "paired",
			sessionToken: session.token,
			person: { name: "Test Person", tier: "board" },
			expiresAt: new Date(session.expiresAt).getTime(),
		});
	});

	it("signs the CLI in for thirty days", async () => {
		const backend = harness();
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(T0);
		const { pollSecret } = await approvedLogin(backend);
		const response = await poll(backend, pollSecret);
		expect(await response.json()).toMatchObject({
			expiresAt: T0 + 30 * DAY_MS,
		});
	});

	it("keeps neither the token nor the IP on the row, and hands the IP to the login email alone", async () => {
		const backend = harness();
		const { pollSecret } = await approvedLogin(backend);
		const response = await poll(backend, pollSecret);
		const { sessionToken } = (await response.json()) as {
			sessionToken: string;
		};
		const row = await onlyRow(backend);
		expect(row.sessionId).toEqual(expect.any(String));
		expect(JSON.stringify(row)).not.toContain(sessionToken);
		expect(JSON.stringify(row)).not.toContain(IP);
		const jobs = await scheduledJobs(backend);
		const emails = jobs.filter(
			(job) => job.name === "cli/loginInternal:sendLoginEmail"
		);
		expect(emails.map((job): unknown => job.args)).toEqual([
			[{ id: row._id, at: expect.any(Number) as number, ip: IP }],
		]);
	});

	it("drops its own session when another poll collects the login first", async () => {
		const backend = harness();
		const { pollSecret } = await approvedLogin(backend);
		const row = await onlyRow(backend);
		const actual =
			await vi.importActual<typeof import("../auth.ts")>("../auth.ts");
		vi.mocked(createAuth).mockImplementationOnce((context) => {
			const auth = actual.createAuth(context);
			async function collectedFirst() {
				await backend.mutation(internal.cli.loginInternal.spend, {
					id: row._id,
					sessionId: "first-session",
					now: Date.now(),
				});
				return auth.$context;
			}
			return { ...auth, $context: collectedFirst() };
		});
		const response = await poll(backend, pollSecret);
		expect(response.status).toBe(404);
		expect(await response.json()).toEqual({ status: "unknown" });
		expect(await authSessions(backend)).toEqual([]);
		const after = await onlyRow(backend);
		expect(after.sessionId).toBe("first-session");
	});
});

describe("the login email", () => {
	it("tells the approver which machine signed in, from where and when, with a link to their sessions", async () => {
		const backend = harness();
		const provider = installFakeEmailProvider();
		await approvedLogin(backend);
		const row = await onlyRow(backend);
		await backend.run((context) =>
			context.db.patch(row._id, { network: "EXAMPLE-NET" })
		);
		await backend.action(internal.cli.loginInternal.sendLoginEmail, {
			id: row._id,
			at: T0,
			ip: IP,
		});
		expect(provider.sent).toHaveLength(1);
		const [email] = provider.sent;
		expect(email.to).toBe("board@example.com");
		for (const fact of [
			HOSTNAME,
			"EXAMPLE-NET, FR",
			IP,
			"12 Dec 2026, 10:00",
			`${SITE}/?settings=security`,
		])
			expect(email.text).toContain(fact);
	});
});

describe("when a login row is deleted", () => {
	it("a start schedules its row's delete at expiry and its network lookup now", async () => {
		const backend = harness();
		await startAndRead(backend);
		const row = await onlyRow(backend);
		const jobs = await scheduledJobs(backend);
		expect(jobs.map(({ name, args }) => ({ name, args }))).toEqual([
			{
				name: "cli/loginInternal:deleteUnspent",
				args: [{ id: row._id }],
			},
			{
				name: "cli/loginInternal:lookupNetwork",
				args: [{ id: row._id }],
			},
		]);
	});

	it.each(["pending", "approve", "deny"] as const)(
		"the delete at expiry removes an uncollected login (%s)",
		async (decision) => {
			const backend = harness();
			const board = await seedPerson(
				backend,
				"board@example.com",
				"board"
			);
			const { code } = await startAndRead(backend);
			if (decision !== "pending")
				await board.mutation(api.cli.login.decide, { code, decision });
			const row = await onlyRow(backend);
			await backend.mutation(internal.cli.loginInternal.deleteUnspent, {
				id: row._id,
			});
			expect(await rows(backend)).toEqual([]);
		}
	);

	it("the delete at expiry keeps a collected login, which its session needs", async () => {
		const backend = harness();
		const { sessionId } = await pairedCli(backend);
		const row = await onlyRow(backend);
		await backend.mutation(internal.cli.loginInternal.deleteUnspent, {
			id: row._id,
		});
		const after = await onlyRow(backend);
		expect(after.sessionId).toBe(sessionId);
	});

	it("the daily purge reads past its first batch, and keeps live and uncollected logins", async () => {
		const backend = harness();
		const { sessionId } = await pairedCli(backend);
		await backend.run(async (context) => {
			const row = {
				hostname: HOSTNAME,
				createdAt: T0,
				expiresAt: T0 + TTL_MS,
			};
			await context.db.insert("cliLogins", {
				...row,
				codeHash: "uncollected",
				pollSecretHash: "uncollected",
			});
			for (let index = 0; index < 120; index += 1)
				await context.db.insert("cliLogins", {
					...row,
					codeHash: `ended-${index}`,
					pollSecretHash: `ended-${index}`,
					sessionId: `ended-${index}`,
				});
		});
		await runAndCollectLogs(backend, () =>
			backend.action(internal.jobs.run, { job: "cliLogins" })
		);
		const jobs = await scheduledJobs(backend);
		const nextBatches = jobs.filter((job) => job.name === "jobs:run");
		const nextBatch = {
			job: "cliLogins",
			batch: { cursor: expect.any(String) as string },
			soFar: expect.any(Number) as number,
		};
		expect(nextBatches.map((job): unknown => job.args)).toEqual([
			[nextBatch],
			[nextBatch],
		]);
		const left = await rows(backend);
		expect(left.map((row) => row.sessionId ?? row.codeHash).sort()).toEqual(
			[sessionId, "uncollected"].sort()
		);
	});
});

describe("what the network lookup sends and keeps", () => {
	it("sends nothing for a caller whose IP is not known", async () => {
		const backend = harness();
		await startLogin(backend, HOSTNAME, { "cf-connecting-ip": "unknown" });
		const row = await onlyRow(backend);
		const rdap = stubAnyRdap();
		await backend.action(internal.cli.loginInternal.lookupNetwork, {
			id: row._id,
		});
		expect(rdap).not.toHaveBeenCalled();
	});

	it.each([
		["null", null, null],
		["a list", ["EXAMPLE-NET"], null],
		["a name that is not text", { name: 7 }, null],
		["a blank name", { name: "  " }, null],
		["a padded name", { name: " EXAMPLE-NET " }, "EXAMPLE-NET"],
		["an overlong name", { name: "N".repeat(500) }, "N".repeat(120)],
	])("reads the network name from %s", async (_kind, answer, network) => {
		vi.stubGlobal("fetch", () =>
			Promise.resolve(new Response(JSON.stringify(answer)))
		);
		expect(await rdapLookup(IP)).toEqual({ network, country: null });
	});

	it("gives up on a lookup that does not answer within three seconds", async () => {
		vi.useFakeTimers();
		vi.stubGlobal(
			"fetch",
			(_input: RequestInfo | URL, init: RequestInit) =>
				new Promise((_resolve, reject) => {
					init.signal!.addEventListener("abort", () => {
						reject(new Error("aborted"));
					});
				})
		);
		const settled = vi.fn();
		const lookup = rdapLookup(IP).then(settled);
		await vi.advanceTimersByTimeAsync(2_999);
		expect(settled).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(settled).toHaveBeenCalledWith({ network: null, country: null });
		await lookup;
	});
});
