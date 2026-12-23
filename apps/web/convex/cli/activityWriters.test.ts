import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { withAuthComponents } from "../../test-stubs/authComponents.ts";
import { seedLogin } from "../../test-stubs/logins.ts";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { CliSpec } from "../lib/cliSpec.ts";
import schema from "../schema.ts";

import { requestHandler } from "./approvals.ts";
import type { ApprovalCommand } from "./commandRegistry.ts";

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

type Backend = TestConvex<typeof schema>;
type AsPerson = ReturnType<Backend["withIdentity"]>;

const T0 = Date.UTC(2026, 11, 12, 9, 0, 0);
const SITE_URL = "https://app.example.com";
const HOSTNAME = "laptop.example.com";
const OTHER_HOSTNAME = "desk.example.com";

const REMOVE_SPEC: CliSpec = {
	command: "tasks.remove",
	entity: "task",
	done: "done",
	action: "delete",
	target: "none",
	describe: "Remove a task",
	whenToUse: "Use when a task should be deleted.",
	approval: ["delete"],
};

const LOOKUP: Record<string, ApprovalCommand> = {
	"tasks.remove": {
		spec: REMOVE_SPEC,
		idArgs: { personId: "people" },
		fields: { personId: undefined },
	},
};

/** The world every case runs in: one board member, signed in on the web. */
type World = { backend: Backend; board: Id<"people">; asBoard: AsPerson };

/** One writer: `arrange` sets up state and returns the act to measure. */
type Case = {
	name: string;
	arrange: (world: World) => Promise<() => Promise<unknown>>;
	expected: (world: World) => Written[];
};

type Written = {
	kind: string;
	actor: string;
	personId: Id<"people"> | undefined;
	label: string | undefined;
};

async function seedBoard(backend: Backend): Promise<World> {
	const email = "board@example.com";
	const authUserId = await seedLogin(backend, email);
	const board = await backend.run((context) =>
		context.db.insert("people", {
			email,
			firstName: "Test",
			lastName: "Board",
			tier: "board",
			stage: "active",
			stageSince: T0,
			authUserId,
		})
	);
	return {
		backend,
		board,
		asBoard: backend.withIdentity({ email, subject: authUserId }),
	};
}

async function startAt(backend: Backend, hostname: string, ip: string) {
	const response = await backend.fetch("/cli/login/start", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"cf-connecting-ip": ip,
			"cf-ipcountry": "FR",
		},
		body: JSON.stringify({ hostname }),
	});
	expect(response.status).toBe(200);
	return (await response.json()) as { code: string; pollSecret: string };
}

function poll(backend: Backend, pollSecret: string) {
	return backend.fetch("/cli/login/poll", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ pollSecret }),
	});
}

function cliLogins(backend: Backend) {
	return backend.run((context) => context.db.query("cliLogins").collect());
}

/** Starts a login for `hostname`, approves it as the board member and polls
 *  it: the poll spends the approval and mints the session. Returns its id. */
async function pairCli(world: World, hostname: string, ip: string) {
	const { code, pollSecret } = await startAt(world.backend, hostname, ip);
	await world.asBoard.mutation(api.cli.login.decide, {
		code,
		decision: "approve",
	});
	const polled = await poll(world.backend, pollSecret);
	expect(polled.status).toBe(200);
	const logins = await cliLogins(world.backend);
	const row = logins.find((candidate) => candidate.hostname === hostname);
	if (row?.sessionId === undefined)
		throw new Error("pairing minted no session");
	return row.sessionId;
}

/** A pending command approval for the board member, made by their CLI. */
async function requestRemove(world: World): Promise<Id<"cliApprovals">> {
	const { id } = await world.backend.run((context) =>
		requestHandler(
			context,
			{
				items: [
					{
						command: "tasks.remove",
						args: { personId: String(world.board) },
					},
				],
			},
			{
				lookup: (command) => LOOKUP[command],
				requester: { personId: world.board, sessionId: "s1" },
			}
		)
	);
	return id;
}

/** The CLI writers' rows, in write order, without the ids that vary. */
async function cliRows(backend: Backend): Promise<Written[]> {
	const rows = await backend.run((context) =>
		context.db.query("activityLog").collect()
	);
	return rows
		.filter((row) => row.kind.startsWith("cli."))
		.sort((first, second) => first._creationTime - second._creationTime)
		.map(({ kind, actor, personId, label }) => ({
			kind,
			actor,
			personId,
			label,
		}));
}

/** Order-free comparison: two rows written in one call may land in any order. */
function canonical(rows: Written[]): string[] {
	return rows.map((row) => JSON.stringify(row)).sort();
}

const CASES: Case[] = [
	{
		name: "login approve",
		arrange: async (world) => {
			const { code } = await startAt(
				world.backend,
				HOSTNAME,
				"203.0.113.10"
			);
			return () =>
				world.asBoard.mutation(api.cli.login.decide, {
					code,
					decision: "approve",
				});
		},
		expected: (world) => [
			{
				kind: "cli.login_approved",
				actor: "person",
				personId: world.board,
				label: HOSTNAME,
			},
		],
	},
	{
		name: "login deny",
		arrange: async (world) => {
			const { code } = await startAt(
				world.backend,
				HOSTNAME,
				"203.0.113.11"
			);
			return () =>
				world.asBoard.mutation(api.cli.login.decide, {
					code,
					decision: "deny",
				});
		},
		expected: (world) => [
			{
				kind: "cli.login_denied",
				actor: "person",
				personId: world.board,
				label: HOSTNAME,
			},
		],
	},
	{
		name: "a second login decide logs nothing",
		arrange: async (world) => {
			const { code } = await startAt(
				world.backend,
				HOSTNAME,
				"203.0.113.12"
			);
			await world.asBoard.mutation(api.cli.login.decide, {
				code,
				decision: "approve",
			});
			return () =>
				world.asBoard.mutation(api.cli.login.decide, {
					code,
					decision: "approve",
				});
		},
		expected: () => [],
	},
	{
		name: "the poll that collects an approved login",
		arrange: async (world) => {
			const { code, pollSecret } = await startAt(
				world.backend,
				HOSTNAME,
				"203.0.113.17"
			);
			await world.asBoard.mutation(api.cli.login.decide, {
				code,
				decision: "approve",
			});
			return () => poll(world.backend, pollSecret);
		},
		expected: (world) => [
			{
				kind: "cli.signed_in",
				actor: "person",
				personId: world.board,
				label: HOSTNAME,
			},
		],
	},
	{
		name: "a lost spend race logs nothing: only the winning sign-in is written",
		arrange: async (world) => {
			const { code, pollSecret } = await startAt(
				world.backend,
				HOSTNAME,
				"203.0.113.13"
			);
			await world.asBoard.mutation(api.cli.login.decide, {
				code,
				decision: "approve",
			});
			const polled = await poll(world.backend, pollSecret);
			expect(polled.status).toBe(200);
			const logins = await cliLogins(world.backend);
			const row = logins[0];
			return () =>
				world.backend.mutation(internal.cli.loginInternal.spend, {
					id: row._id,
					sessionId: "late-session",
					now: Date.now(),
				});
		},
		expected: () => [],
	},
	{
		name: "revoke a CLI session the person owns",
		arrange: async (world) => {
			const sessionId = await pairCli(world, HOSTNAME, "203.0.113.14");
			return () =>
				world.asBoard.mutation(api.cli.sessions.revoke, { sessionId });
		},
		expected: (world) => [
			{
				kind: "cli.session_revoked",
				actor: "person",
				personId: world.board,
				label: HOSTNAME,
			},
		],
	},
	{
		name: "revokeAllFor with two CLI sessions writes two system rows",
		arrange: async (world) => {
			await pairCli(world, HOSTNAME, "203.0.113.15");
			await pairCli(world, OTHER_HOSTNAME, "203.0.113.16");
			await world.backend.run((context) =>
				context.db.patch(world.board, { tier: "member" })
			);
			return () =>
				world.backend.mutation(internal.cli.sessions.revokeAllFor, {
					personId: world.board,
				});
		},
		expected: (world) => [
			{
				kind: "cli.session_revoked",
				actor: "system",
				personId: world.board,
				label: HOSTNAME,
			},
			{
				kind: "cli.session_revoked",
				actor: "system",
				personId: world.board,
				label: OTHER_HOSTNAME,
			},
		],
	},
	{
		name: "command approve",
		arrange: async (world) => {
			const id = await requestRemove(world);
			return () =>
				world.asBoard.mutation(api.cli.approvals.decide, {
					id,
					decision: "approve",
				});
		},
		expected: (world) => [
			{
				kind: "cli.command_approved",
				actor: "person",
				personId: world.board,
				label: "tasks.remove",
			},
		],
	},
	{
		name: "command deny",
		arrange: async (world) => {
			const id = await requestRemove(world);
			return () =>
				world.asBoard.mutation(api.cli.approvals.decide, {
					id,
					decision: "deny",
				});
		},
		expected: (world) => [
			{
				kind: "cli.command_denied",
				actor: "person",
				personId: world.board,
				label: "tasks.remove",
			},
		],
	},
];

describe("CLI activity writers: one row per event, with its actor and person", () => {
	beforeEach(() => {
		vi.stubEnv("SITE_URL", SITE_URL);
		vi.stubEnv(
			"BETTER_AUTH_SECRET",
			"test-secret-at-least-32-characters-long"
		);
	});

	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it.each(CASES)("$name", async ({ arrange, expected }) => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const world = await seedBoard(backend);
		const act = await arrange(world);
		const before = await cliRows(backend);
		await act();
		const after = await cliRows(backend);
		const written = after.slice(before.length);
		expect(canonical(written)).toEqual(canonical(expected(world)));
	});
});
