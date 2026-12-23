import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { withAuthComponents } from "../../test-stubs/authComponents.ts";
import { seedLogin } from "../../test-stubs/logins.ts";
import { runAndCollectLogs } from "../../test-stubs/runAndCollectLogs.ts";
import { api, components, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { CLI_USER_AGENT_PREFIX } from "../lib/cliSpec.ts";
import { cliMessages } from "../lib/errors/cli.ts";
import schema from "../schema.ts";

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

const T0 = Date.UTC(2026, 11, 12, 9, 0, 0);
const TTL_MS = 600_000;

type Backend = TestConvex<typeof schema>;

function harness(): Backend {
	return withAuthComponents(convexTest(schema, modules));
}

beforeEach(() => {
	vi.stubEnv("SITE_URL", "https://app.example.com");
	vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-at-least-32-characters-long");
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
});

/** A person linked to a fresh login, returned with the login id. */
async function seedPerson(
	backend: Backend,
	email: string,
	tier: "member" | "board" | "admin"
) {
	const authUserId = await seedLogin(backend, email);
	const personId = await backend.run((context) =>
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
	return { personId, authUserId };
}

/** A session row for `userId`, a CLI one when `cli` is set. Returns its id. */
async function seedSession(
	backend: Backend,
	userId: string,
	options: { cli: boolean; hostname?: string }
): Promise<string> {
	const session = (await backend.mutation(
		components.betterAuth.adapter.create,
		{
			input: {
				model: "session",
				data: {
					userId,
					token: `token-${userId}-${crypto.randomUUID()}`,
					expiresAt: T0 + TTL_MS,
					createdAt: T0,
					updatedAt: T0,
					userAgent: options.cli
						? CLI_USER_AGENT_PREFIX + (options.hostname ?? "laptop")
						: "Mozilla/5.0",
				},
			},
		}
	)) as { _id: string };
	return session._id;
}

/** `count` web sessions for `userId`, written before any CLI session a test adds. */
async function seedWebSessions(
	backend: Backend,
	userId: string,
	count: number
): Promise<void> {
	for (let index = 0; index < count; index++)
		await seedSession(backend, userId, { cli: false });
}

/** The login row a CLI session was minted from. */
async function seedLoginRow(backend: Backend, sessionId: string) {
	return backend.run((context) =>
		context.db.insert("cliLogins", {
			codeHash: `code-${sessionId}`,
			pollSecretHash: `poll-${sessionId}`,
			hostname: "laptop.example.com",
			network: "Example Net",
			country: "FR",
			createdAt: T0,
			expiresAt: T0 + TTL_MS,
			sessionId,
		})
	);
}

async function sessionExists(backend: Backend, sessionId: string) {
	const row: unknown = await backend.run((context) =>
		context.runQuery(components.betterAuth.adapter.findOne, {
			model: "session",
			where: [{ field: "_id", value: sessionId }],
		})
	);
	return row !== null;
}

async function loginRowExists(backend: Backend, sessionId: string) {
	const rows = await backend.run((context) =>
		context.db
			.query("cliLogins")
			.filter((query) => query.eq(query.field("sessionId"), sessionId))
			.collect()
	);
	return rows.length > 0;
}

function asSignedIn(backend: Backend, authUserId: string) {
	return backend.withIdentity({ subject: authUserId });
}

function cliCaller(backend: Backend, authUserId: string) {
	return backend.withIdentity({
		subject: authUserId,
		client: "cli",
		sessionId: "some-session",
	});
}

describe("cli.sessions.mine", () => {
	it("lists the caller's own CLI sessions, not their web sessions or anyone else's", async () => {
		const backend = harness();
		const alice = await seedPerson(backend, "alice@example.com", "board");
		const bob = await seedPerson(backend, "bob@example.com", "board");
		const aliceCli = await seedSession(backend, alice.authUserId, {
			cli: true,
		});
		await seedLoginRow(backend, aliceCli);
		await seedSession(backend, alice.authUserId, { cli: false });
		await seedSession(backend, bob.authUserId, { cli: true });

		const sessions = await asSignedIn(backend, alice.authUserId).query(
			api.cli.sessions.mine,
			{}
		);

		expect(sessions).toHaveLength(1);
		expect(sessions[0]).toMatchObject({
			sessionId: aliceCli,
			hostname: "laptop.example.com",
			network: "Example Net",
			country: "FR",
			lastUsedAt: T0,
			expiresAt: T0 + TTL_MS,
		});
	});

	it("shows where a session signed in, never its token, its IP or who approved it", async () => {
		const backend = harness();
		const alice = await seedPerson(backend, "alice@example.com", "board");
		const sessionId = await seedSession(backend, alice.authUserId, {
			cli: true,
		});
		const loginId = await seedLoginRow(backend, sessionId);
		await backend.run((context) =>
			context.db.patch(loginId, {
				ip: "203.0.113.7",
				approvedBy: alice.personId,
			})
		);

		expect(
			await asSignedIn(backend, alice.authUserId).query(
				api.cli.sessions.mine,
				{}
			)
		).toEqual([
			{
				sessionId,
				hostname: "laptop.example.com",
				network: "Example Net",
				country: "FR",
				lastUsedAt: T0,
				expiresAt: T0 + TTL_MS,
			},
		]);
	});

	it("still lists a session whose login row is gone, by its own hostname", async () => {
		const backend = harness();
		const alice = await seedPerson(backend, "alice@example.com", "board");
		const sessionId = await seedSession(backend, alice.authUserId, {
			cli: true,
			hostname: "desktop",
		});

		const sessions = await asSignedIn(backend, alice.authUserId).query(
			api.cli.sessions.mine,
			{}
		);

		expect(sessions).toMatchObject([{ sessionId, hostname: "desktop" }]);
	});

	it("lists a CLI session behind more than a page of web sessions", async () => {
		const backend = harness();
		const alice = await seedPerson(backend, "alice@example.com", "board");
		await seedWebSessions(backend, alice.authUserId, 105);
		const cli = await seedSession(backend, alice.authUserId, { cli: true });
		await seedLoginRow(backend, cli);

		const sessions = await asSignedIn(backend, alice.authUserId).query(
			api.cli.sessions.mine,
			{}
		);

		expect(sessions.map((session) => session.sessionId)).toEqual([cli]);
	});

	it("refuses a CLI caller", async () => {
		const backend = harness();
		const alice = await seedPerson(backend, "alice@example.com", "board");
		await expect(
			cliCaller(backend, alice.authUserId).query(
				api.cli.sessions.mine,
				{}
			)
		).rejects.toThrow(cliMessages.CliNotExposed);
	});
});

describe("cli.sessions.revoke", () => {
	it("ends the caller's own CLI session and forgets its login row", async () => {
		const backend = harness();
		const alice = await seedPerson(backend, "alice@example.com", "board");
		const sessionId = await seedSession(backend, alice.authUserId, {
			cli: true,
		});
		await seedLoginRow(backend, sessionId);

		await asSignedIn(backend, alice.authUserId).mutation(
			api.cli.sessions.revoke,
			{ sessionId }
		);

		expect(await sessionExists(backend, sessionId)).toBe(false);
		expect(await loginRowExists(backend, sessionId)).toBe(false);
	});

	it("expires the session's pending and approved approvals, and leaves other sessions' alone", async () => {
		const backend = harness();
		const alice = await seedPerson(backend, "alice@example.com", "board");
		const sessionId = await seedSession(backend, alice.authUserId, {
			cli: true,
		});
		const otherId = await seedSession(backend, alice.authUserId, {
			cli: true,
			hostname: "desktop",
		});
		const expiresAt = Date.now() + TTL_MS;
		const item = {
			command: "people.transition-many",
			argsJson: "{}",
			label: "Apply",
			status: "open" as const,
		};
		function seedApproval(sid: string, state: "pending" | "approved") {
			return backend.run((context) =>
				context.db.insert("cliApprovals", {
					requesterPersonId: alice.personId,
					sessionId: sid,
					items: [item],
					state,
					createdAt: T0,
					expiresAt,
				})
			);
		}
		const pending = await seedApproval(sessionId, "pending");
		const approved = await seedApproval(sessionId, "approved");
		const elsewhere = await seedApproval(otherId, "approved");

		await asSignedIn(backend, alice.authUserId).mutation(
			api.cli.sessions.revoke,
			{ sessionId }
		);

		async function stateOf(id: Id<"cliApprovals">) {
			const row = await backend.run((context) => context.db.get(id));
			return row?.state;
		}
		expect(await stateOf(pending)).toBe("expired");
		expect(await stateOf(approved)).toBe("expired");
		expect(await stateOf(elsewhere)).toBe("approved");
	});

	it("refuses a second revoke of the same session as unknown", async () => {
		const backend = harness();
		const alice = await seedPerson(backend, "alice@example.com", "board");
		const sessionId = await seedSession(backend, alice.authUserId, {
			cli: true,
		});
		await seedLoginRow(backend, sessionId);
		const asAlice = asSignedIn(backend, alice.authUserId);
		await asAlice.mutation(api.cli.sessions.revoke, { sessionId });

		await expect(
			asAlice.mutation(api.cli.sessions.revoke, { sessionId })
		).rejects.toThrow(cliMessages.CliSessionNotFound);
	});

	it("refuses another person's session as unknown and leaves it alone", async () => {
		const backend = harness();
		const alice = await seedPerson(backend, "alice@example.com", "board");
		const bob = await seedPerson(backend, "bob@example.com", "board");
		const bobCli = await seedSession(backend, bob.authUserId, {
			cli: true,
		});
		await seedLoginRow(backend, bobCli);

		await expect(
			asSignedIn(backend, alice.authUserId).mutation(
				api.cli.sessions.revoke,
				{ sessionId: bobCli }
			)
		).rejects.toThrow(cliMessages.CliSessionNotFound);
		expect(await sessionExists(backend, bobCli)).toBe(true);
		expect(await loginRowExists(backend, bobCli)).toBe(true);
	});

	it("refuses an unknown session the same way", async () => {
		const backend = harness();
		const alice = await seedPerson(backend, "alice@example.com", "board");
		await expect(
			asSignedIn(backend, alice.authUserId).mutation(
				api.cli.sessions.revoke,
				{ sessionId: "no-such-session" }
			)
		).rejects.toThrow(cliMessages.CliSessionNotFound);
	});

	it("does not end a web session of the caller", async () => {
		const backend = harness();
		const alice = await seedPerson(backend, "alice@example.com", "board");
		const web = await seedSession(backend, alice.authUserId, {
			cli: false,
		});

		await expect(
			asSignedIn(backend, alice.authUserId).mutation(
				api.cli.sessions.revoke,
				{ sessionId: web }
			)
		).rejects.toThrow(cliMessages.CliSessionNotFound);
		expect(await sessionExists(backend, web)).toBe(true);
	});

	it("refuses a CLI caller", async () => {
		const backend = harness();
		const alice = await seedPerson(backend, "alice@example.com", "board");
		const sessionId = await seedSession(backend, alice.authUserId, {
			cli: true,
		});
		await expect(
			cliCaller(backend, alice.authUserId).mutation(
				api.cli.sessions.revoke,
				{ sessionId }
			)
		).rejects.toThrow(cliMessages.CliNotExposed);
		expect(await sessionExists(backend, sessionId)).toBe(true);
	});
});

describe("demotion ends CLI sessions", () => {
	it("schedules revokeAllFor for a board member demoted to member", async () => {
		const backend = harness();
		const actor = await seedPerson(backend, "actor@example.com", "board");
		const target = await seedPerson(backend, "target@example.com", "board");

		await asSignedIn(backend, actor.authUserId).mutation(
			api.lifecycle.transition,
			{
				personId: target.personId,
				event: { type: "SET_ROLE", tier: "member" },
			}
		);

		const jobs = await backend.run((context) =>
			context.db.system.query("_scheduled_functions").collect()
		);
		expect(jobs).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					name: "cli/sessions:revokeAllFor",
					args: [{ personId: target.personId }],
				}),
			])
		);
	});

	it("ends the CLI sessions of a board member who is removed for cause or leaves", async () => {
		for (const event of [
			{ type: "KICK_OUT" },
			{ type: "MARK_LEFT" },
		] as const) {
			const backend = harness();
			const actor = await seedPerson(
				backend,
				"actor@example.com",
				"board"
			);
			const target = await seedPerson(
				backend,
				"target@example.com",
				"board"
			);
			const cli = await seedSession(backend, target.authUserId, {
				cli: true,
			});
			await seedLoginRow(backend, cli);

			await runAndCollectLogs(backend, () =>
				asSignedIn(backend, actor.authUserId).mutation(
					api.lifecycle.transition,
					{ personId: target.personId, event }
				)
			);

			expect(await sessionExists(backend, cli)).toBe(false);
			expect(await loginRowExists(backend, cli)).toBe(false);
		}
	});

	it("ends a demoted board member's CLI sessions past the first page and keeps their web sessions", async () => {
		const backend = harness();
		const actor = await seedPerson(backend, "actor@example.com", "board");
		const target = await seedPerson(backend, "target@example.com", "board");
		await seedWebSessions(backend, target.authUserId, 105);
		const cli = await seedSession(backend, target.authUserId, {
			cli: true,
		});
		await seedLoginRow(backend, cli);

		await runAndCollectLogs(backend, () =>
			asSignedIn(backend, actor.authUserId).mutation(
				api.lifecycle.transition,
				{
					personId: target.personId,
					event: { type: "SET_ROLE", tier: "member" },
				}
			)
		);

		expect(await sessionExists(backend, cli)).toBe(false);
		expect(await loginRowExists(backend, cli)).toBe(false);
		const webLeft: unknown = await backend.run((context) =>
			context.runQuery(components.betterAuth.adapter.findMany, {
				model: "session",
				where: [{ field: "userId", value: target.authUserId }],
				paginationOpts: { cursor: null, numItems: 1000 },
			})
		);
		expect((webLeft as { page: unknown[] }).page).toHaveLength(105);
	});

	it("keeps CLI sessions when a person is board level again before the job runs", async () => {
		const backend = harness();
		const target = await seedPerson(backend, "target@example.com", "board");
		const cli = await seedSession(backend, target.authUserId, {
			cli: true,
		});
		await seedLoginRow(backend, cli);

		await backend.mutation(internal.cli.sessions.revokeAllFor, {
			personId: target.personId,
		});

		expect(await sessionExists(backend, cli)).toBe(true);
		expect(await loginRowExists(backend, cli)).toBe(true);
	});

	it("keeps CLI sessions when an admin moves to board", async () => {
		const backend = harness();
		const actor = await seedPerson(backend, "actor@example.com", "board");
		const target = await seedPerson(backend, "target@example.com", "admin");
		const cli = await seedSession(backend, target.authUserId, {
			cli: true,
		});
		await seedLoginRow(backend, cli);

		await runAndCollectLogs(backend, () =>
			asSignedIn(backend, actor.authUserId).mutation(
				api.lifecycle.transition,
				{
					personId: target.personId,
					event: { type: "SET_ROLE", tier: "board" },
				}
			)
		);

		expect(await sessionExists(backend, cli)).toBe(true);
		expect(await loginRowExists(backend, cli)).toBe(true);
	});

	it("revokeAllFor does nothing for a person erased before the job runs", async () => {
		const backend = harness();
		const { personId } = await seedPerson(
			backend,
			"gone@example.com",
			"member"
		);
		await backend.run((context) => context.db.delete(personId));
		await expect(
			backend.mutation(internal.cli.sessions.revokeAllFor, { personId })
		).resolves.toBeNull();
	});

	it("revokeAllFor does nothing for a person with no login", async () => {
		const backend = harness();
		const personId = await backend.run((context) =>
			context.db.insert("people", {
				email: "nologin@example.com",
				firstName: "No",
				lastName: "Login",
				tier: "member",
				stage: "active",
				stageSince: T0,
			})
		);
		await expect(
			backend.mutation(internal.cli.sessions.revokeAllFor, { personId })
		).resolves.toBeNull();
	});
});

describe("cli.sessions.logout", () => {
	it("ends the CLI session the call came from and forgets its login row", async () => {
		const backend = harness();
		const alice = await seedPerson(backend, "alice@example.com", "board");
		const sessionId = await seedSession(backend, alice.authUserId, {
			cli: true,
		});
		await seedLoginRow(backend, sessionId);

		await cliCallerFor(backend, alice.authUserId, sessionId).mutation(
			api.cli.sessions.logout,
			{}
		);

		expect(await sessionExists(backend, sessionId)).toBe(false);
		expect(await loginRowExists(backend, sessionId)).toBe(false);
	});

	it("refuses a web caller, which has no CLI session to end", async () => {
		const backend = harness();
		const alice = await seedPerson(backend, "alice@example.com", "board");
		const webId = await seedSession(backend, alice.authUserId, {
			cli: false,
		});

		await expect(
			asSignedIn(backend, alice.authUserId).mutation(
				api.cli.sessions.logout,
				{}
			)
		).toBeRefusedAs("CliSessionNotFound");
		expect(await sessionExists(backend, webId)).toBe(true);
	});

	it("ends only the calling session: the same person's other CLI sessions and web sessions stay", async () => {
		const backend = harness();
		const alice = await seedPerson(backend, "alice@example.com", "board");
		const sessionId = await seedSession(backend, alice.authUserId, {
			cli: true,
		});
		const otherCli = await seedSession(backend, alice.authUserId, {
			cli: true,
			hostname: "desktop",
		});
		const webId = await seedSession(backend, alice.authUserId, {
			cli: false,
		});

		await cliCallerFor(backend, alice.authUserId, sessionId).mutation(
			api.cli.sessions.logout,
			{}
		);

		expect(await sessionExists(backend, sessionId)).toBe(false);
		expect(await sessionExists(backend, otherCli)).toBe(true);
		expect(await sessionExists(backend, webId)).toBe(true);
	});
});

function cliCallerFor(backend: Backend, authUserId: string, sessionId: string) {
	return backend.withIdentity({
		subject: authUserId,
		client: "cli",
		sessionId,
	});
}
