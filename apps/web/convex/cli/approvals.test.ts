import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { withAuthComponents } from "../../test-stubs/authComponents.ts";
import { api, components, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { consumeApproval } from "../lib/approvalConsume.ts";
import { canonicalArgsJson, type CliSpec } from "../lib/cliSpec.ts";
import { type CliError, cliMessages } from "../lib/errors/cli.ts";
import schema from "../schema.ts";

import { pageHandler, requestHandler } from "./approvals.ts";
import type { ApprovalCommand, CommandLookup } from "./commandRegistry.ts";

// The real endpoint looks commands up in the registry; these tests swap in
// their own entries (`testLookup`) so the happy path runs through `request`.
vi.mock("./commandRegistry.ts", async (importOriginal) => ({
	...(await importOriginal<typeof import("./commandRegistry.ts")>()),
	commandEntry: (command: string) => testLookup(command),
}));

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

const T0 = Date.UTC(2026, 11, 12, 9, 0, 0);
const TTL_MS = 10 * 60 * 1000;
const SITE_URL = "https://app.example.com";
const SESSION = "s1";

const REMOVE_SPEC: CliSpec = {
	command: "tasks.remove",
	describe: "Remove a task",
	whenToUse: "Use when a task should be deleted.",
	approval: ["delete"],
};

const LIST_SPEC: CliSpec = {
	command: "tasks.list",
	describe: "List tasks",
	whenToUse: "Use to read tasks.",
};

const WIPE_SPEC: CliSpec = {
	...REMOVE_SPEC,
	command: "tasks.wipe",
	forbiddenArgs: ["force"],
};

const NOTE_SPEC: CliSpec = {
	command: "tasks.note",
	describe: "Add a note to a task",
	whenToUse: "Use to note something on a task.",
	approval: ["notify"],
};

const TRANSITION_MANY_SPEC: CliSpec = {
	command: "people.transition-many",
	describe: "Apply one lifecycle event to several people",
	whenToUse: "Use when several people's stage changes after one decision.",
	approval: ["access", "notify"],
};

const ENTRIES: Record<string, ApprovalCommand> = {
	"tasks.remove": { spec: REMOVE_SPEC, idArgs: { personId: "people" } },
	"people.transition-many": {
		spec: TRANSITION_MANY_SPEC,
		idListArgs: { personIds: "people" },
	},
	"tasks.note": { spec: NOTE_SPEC, idArgs: { personId: "people" } },
	"tasks.list": { spec: LIST_SPEC },
	"tasks.wipe": { spec: WIPE_SPEC },
};

function testLookup(command: string): ApprovalCommand | undefined {
	return Object.hasOwn(ENTRIES, command) ? ENTRIES[command] : undefined;
}

async function seedBoard(backend: Backend, email: string) {
	const id = await backend.run((context) =>
		context.db.insert("people", {
			email,
			firstName: "Test",
			lastName: "Person",
			tier: "board",
			stage: "active",
			stageSince: T0,
		})
	);
	return { id, asWeb: backend.withIdentity({ email }) };
}

function asCli(backend: Backend, email: string, sessionId = SESSION) {
	return backend.withIdentity({ email, client: "cli", sessionId });
}

function requestAs(
	backend: Backend,
	requester: Id<"people">,
	items: { command: string; args: Record<string, unknown> }[],
	lookup: CommandLookup = testLookup,
	sessionId = SESSION
) {
	return backend.run((context) =>
		requestHandler(
			context,
			{ items },
			{
				lookup,
				requester: { personId: requester, sessionId },
			}
		)
	);
}

function removeFor(personId: Id<"people">) {
	return [{ command: "tasks.remove", args: { personId: String(personId) } }];
}

function rowOf(backend: Backend, id: Id<"cliApprovals">) {
	return backend.run((context) => context.db.get(id));
}

/** The consume result as a plain value: convex-test cannot return a Result. */
async function consume(
	backend: Backend,
	input: {
		approvalId: Id<"cliApprovals">;
		sessionId?: string;
		personId: Id<"people">;
		command?: string;
		args?: Record<string, unknown>;
	}
): Promise<{ isOk: boolean; error?: CliError }> {
	return backend.run(async (context) => {
		const result = await consumeApproval(context, {
			approvalId: input.approvalId,
			sessionId: input.sessionId ?? SESSION,
			personId: input.personId,
			command: input.command ?? "tasks.remove",
			argsJson: canonicalArgsJson(
				input.args ?? { personId: String(input.personId) }
			),
		});
		return result.isOk()
			? { isOk: true }
			: { isOk: false, error: result.error };
	});
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(T0);
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
});

describe("cli approvals: request", () => {
	beforeEach(() => {
		vi.stubEnv("SITE_URL", SITE_URL);
	});

	it("stores the CLI session and the requester, and returns the site link", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await seedBoard(backend, "board@example.com");
		const cli = backend.withIdentity({
			email: "board@example.com",
			client: "cli",
			sessionId: "s1",
		});
		const result = await cli.mutation(api.cli.approvals.request, {
			items: removeFor(board.id),
		});
		expect(result.url).toBe(`${SITE_URL}/cli/approve?id=${result.id}`);
		const stored = await rowOf(backend, result.id);
		expect(stored?.sessionId).toBe("s1");
		expect(stored?.requesterPersonId).toBe(board.id);
	});

	it("refuses a CLI identity that carries no session id", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await seedBoard(backend, "board@example.com");
		const cli = backend.withIdentity({
			email: "board@example.com",
			client: "cli",
		});
		await expect(
			cli.mutation(api.cli.approvals.request, {
				items: removeFor(board.id),
			})
		).rejects.toThrow(cliMessages.CliNotExposed);
	});

	it("refuses to build a link when SITE_URL is unset", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await seedBoard(backend, "board@example.com");
		vi.stubEnv("SITE_URL", "");
		const cli = backend.withIdentity({
			email: "board@example.com",
			client: "cli",
			sessionId: "s1",
		});
		await expect(
			cli.mutation(api.cli.approvals.request, {
				items: removeFor(board.id),
			})
		).rejects.toThrow("SITE_URL is not set");
	});

	it("refuses a web caller", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await seedBoard(backend, "board@example.com");
		await expect(
			board.asWeb.mutation(api.cli.approvals.request, {
				items: [{ command: "tasks.remove", args: {} }],
			})
		).rejects.toThrow(cliMessages.CliNotExposed);
	});

	it("refuses a command the registry does not expose", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		await seedBoard(backend, "board@example.com");
		await expect(
			asCli(backend, "board@example.com").mutation(
				api.cli.approvals.request,
				{
					items: [{ command: "tasks.unknown", args: {} }],
				}
			)
		).rejects.toThrow(cliMessages.CliNotExposed);
	});

	it("refuses a command with no approval", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await seedBoard(backend, "board@example.com");
		await expect(
			requestAs(backend, board.id, [{ command: "tasks.list", args: {} }])
		).rejects.toThrow(cliMessages.CliNotExposed);
	});

	it("refuses a call that sets a forbidden arg", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await seedBoard(backend, "board@example.com");
		await expect(
			requestAs(backend, board.id, [
				{ command: "tasks.wipe", args: { force: true } },
			])
		).rejects.toThrow(cliMessages.CliNotExposed);
	});

	it("caps a request at 50 calls: 0 and 51 refused, 50 accepted", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await seedBoard(backend, "board@example.com");
		await expect(requestAs(backend, board.id, [])).rejects.toThrow(
			cliMessages.CliBatchInvalid
		);
		const call = {
			command: "tasks.remove",
			args: { personId: String(board.id) },
		};
		const fiftyOne = Array.from({ length: 51 }, () => call);
		await expect(requestAs(backend, board.id, fiftyOne)).rejects.toThrow(
			cliMessages.CliBatchInvalid
		);
		const fifty = fiftyOne.slice(1);
		const { id } = await requestAs(backend, board.id, fifty);
		const stored = await rowOf(backend, id);
		expect(stored?.items).toHaveLength(50);
	});

	it("labels an id arg with the document's display name, a bad or deleted id with the raw id", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await seedBoard(backend, "board@example.com");
		const gone = await backend.run(async (context) => {
			const id = await context.db.insert("people", {
				email: "gone@example.com",
				firstName: "Gone",
				lastName: "Person",
				tier: "member",
				stage: "active",
				stageSince: T0,
			});
			await context.db.delete(id);
			return id;
		});
		const { id } = await requestAs(backend, board.id, [
			...removeFor(board.id),
			{ command: "tasks.remove", args: { personId: "not-an-id" } },
			{ command: "tasks.remove", args: { personId: String(gone) } },
		]);
		const stored = await rowOf(backend, id);
		const labels = (stored?.items ?? []).map(
			(item: { label: string }) => item.label
		);
		expect(labels).toEqual([
			"Remove a task: Test Person",
			"Remove a task: not-an-id",
			`Remove a task: ${String(gone)}`,
		]);
	});
});

describe("cli approvals: list id args", () => {
	beforeEach(() => {
		vi.stubEnv("SITE_URL", SITE_URL);
	});

	it("labels each id in a list arg with its name and keeps the raw ids out of the args", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await seedBoard(backend, "board@example.com");
		const other = await backend.run((context) =>
			context.db.insert("people", {
				email: "other@example.com",
				firstName: "Other",
				lastName: "Member",
				tier: "member",
				stage: "active",
				stageSince: T0,
			})
		);
		const { id } = await requestAs(backend, board.id, [
			{
				command: "people.transition-many",
				args: {
					personIds: [String(board.id), String(other)],
					event: "promote",
				},
			},
		]);
		const stored = await rowOf(backend, id);
		expect(stored?.items[0]?.label).toBe(
			"Apply one lifecycle event to several people: Test Person, Other Member"
		);
		const page = await backend.run((context) =>
			pageHandler(
				context,
				{ id: String(id), viewerId: board.id },
				testLookup
			)
		);
		const args = page?.groups[0]?.items[0]?.args.map((line) => line.key);
		expect(args).toEqual(["event"]);
	});
});

describe("cli approvals: page and decide", () => {
	it("forPage returns the requester's page", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await seedBoard(backend, "board@example.com");
		const { id } = await requestAs(backend, board.id, removeFor(board.id));
		const page = await backend.run((context) =>
			pageHandler(context, { id, viewerId: board.id }, testLookup)
		);
		expect(page).toMatchObject({
			title: "Approve 1 command-line action?",
			createdAt: T0,
			expiresAt: T0 + TTL_MS,
			state: "pending",
			groups: [
				{
					command: "tasks.remove",
					describe: "Remove a task",
					effect: "Permanently deletes data.",
					items: [{ label: "Remove a task: Test Person", args: [] }],
				},
			],
		});
	});

	it("forPage shows each non-id arg: a string, and a long multi-line one as a block; id args and approvalId do not appear", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await seedBoard(backend, "board@example.com");
		const body = `first line\n${"x".repeat(250)}`;
		const { id } = await requestAs(backend, board.id, [
			{
				command: "tasks.note",
				args: {
					personId: String(board.id),
					title: "Ship it",
					body,
					approvalId: "dropped",
				},
			},
		]);
		const page = await board.asWeb.query(api.cli.approvals.forPage, { id });
		expect(page?.groups[0]?.items[0]?.args).toEqual([
			{ key: "body", value: body, isLong: true },
			{ key: "title", value: "Ship it", isLong: false },
		]);
	});

	it("forPage names the hostname of the CLI session that made the request, from its user agent; null for a web session", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await seedBoard(backend, "board@example.com");
		const cliSession = (await backend.mutation(
			components.betterAuth.adapter.create,
			{
				input: {
					model: "session",
					data: {
						userId: "user-1",
						token: "cli-token",
						expiresAt: T0 + TTL_MS,
						createdAt: T0,
						updatedAt: T0,
						userAgent: "jfloor-cli/laptop.example.com",
					},
				},
			}
		)) as { _id: string };
		const webSession = (await backend.mutation(
			components.betterAuth.adapter.create,
			{
				input: {
					model: "session",
					data: {
						userId: "user-1",
						token: "web-token",
						expiresAt: T0 + TTL_MS,
						createdAt: T0,
						updatedAt: T0,
						userAgent: "Mozilla/5.0",
					},
				},
			}
		)) as { _id: string };
		const { id } = await requestAs(
			backend,
			board.id,
			removeFor(board.id),
			testLookup,
			cliSession._id
		);
		const fromCli = await board.asWeb.query(api.cli.approvals.forPage, {
			id,
		});
		expect(fromCli?.hostname).toBe("laptop.example.com");
		const web = await requestAs(
			backend,
			board.id,
			removeFor(board.id),
			testLookup,
			webSession._id
		);
		const fromWeb = await board.asWeb.query(api.cli.approvals.forPage, {
			id: web.id,
		});
		expect(fromWeb?.hostname).toBeNull();
	});

	it("forPage is null for another board member, an unknown id and a malformed id", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await seedBoard(backend, "board@example.com");
		const other = await seedBoard(backend, "other@example.com");
		const { id } = await requestAs(backend, board.id, removeFor(board.id));
		expect(
			await other.asWeb.query(api.cli.approvals.forPage, { id })
		).toBeNull();
		expect(
			await board.asWeb.query(api.cli.approvals.forPage, {
				id: "not-an-id",
			})
		).toBeNull();
		await backend.run((context) => context.db.delete(id));
		expect(
			await board.asWeb.query(api.cli.approvals.forPage, { id })
		).toBeNull();
	});

	it("decide refuses a CLI caller", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await seedBoard(backend, "board@example.com");
		const { id } = await requestAs(backend, board.id, removeFor(board.id));
		await expect(
			asCli(backend, "board@example.com").mutation(
				api.cli.approvals.decide,
				{
					id,
					decision: "approve",
				}
			)
		).rejects.toThrow(cliMessages.CliNotExposed);
	});

	it("decide deny stores the denied state", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await seedBoard(backend, "board@example.com");
		const { id } = await requestAs(backend, board.id, removeFor(board.id));
		expect(
			await board.asWeb.mutation(api.cli.approvals.decide, {
				id,
				decision: "deny",
			})
		).toEqual({ state: "denied" });
		const stored = await rowOf(backend, id);
		expect(stored?.state).toBe("denied");
	});

	it("decide by another board member changes nothing and returns null", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await seedBoard(backend, "board@example.com");
		const other = await seedBoard(backend, "other@example.com");
		const { id } = await requestAs(backend, board.id, removeFor(board.id));
		expect(
			await other.asWeb.mutation(api.cli.approvals.decide, {
				id,
				decision: "approve",
			})
		).toBeNull();
		const stored = await rowOf(backend, id);
		expect(stored?.state).toBe("pending");
	});
});

describe("cli approvals: consume", () => {
	it("succeeds once for an approved item, then refuses", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await seedBoard(backend, "board@example.com");
		const { id } = await requestAs(backend, board.id, removeFor(board.id));
		await board.asWeb.mutation(api.cli.approvals.decide, {
			id,
			decision: "approve",
		});
		const approved = await consume(backend, {
			approvalId: id,
			personId: board.id,
		});
		expect(approved.isOk).toBe(true);
		const second = await consume(backend, {
			approvalId: id,
			personId: board.id,
		});
		expect(second.error).toEqual({ type: "CliApprovalMismatch" });
	});

	it("refuses mismatched args", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await seedBoard(backend, "board@example.com");
		const { id } = await requestAs(backend, board.id, removeFor(board.id));
		await board.asWeb.mutation(api.cli.approvals.decide, {
			id,
			decision: "approve",
		});
		const result = await consume(backend, {
			approvalId: id,
			personId: board.id,
			args: { personId: "someone-else" },
		});
		expect(result.error).toEqual({ type: "CliApprovalMismatch" });
	});

	it("refuses another session and another person with CliApprovalRequired", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await seedBoard(backend, "board@example.com");
		const other = await seedBoard(backend, "other@example.com");
		const { id } = await requestAs(backend, board.id, removeFor(board.id));
		await board.asWeb.mutation(api.cli.approvals.decide, {
			id,
			decision: "approve",
		});
		const session = await consume(backend, {
			approvalId: id,
			personId: board.id,
			sessionId: "s2",
		});
		expect(session.error).toEqual({ type: "CliApprovalRequired" });
		const person = await consume(backend, {
			approvalId: id,
			personId: other.id,
		});
		expect(person.error).toEqual({ type: "CliApprovalRequired" });
	});

	it("refuses a pending and a denied approval with CliApprovalRequired", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await seedBoard(backend, "board@example.com");
		const pending = await requestAs(backend, board.id, removeFor(board.id));
		const result = await consume(backend, {
			approvalId: pending.id,
			personId: board.id,
		});
		expect(result.error).toEqual({ type: "CliApprovalRequired" });

		const denied = await requestAs(backend, board.id, removeFor(board.id));
		await board.asWeb.mutation(api.cli.approvals.decide, {
			id: denied.id,
			decision: "deny",
		});
		const after = await consume(backend, {
			approvalId: denied.id,
			personId: board.id,
		});
		expect(after.error).toEqual({ type: "CliApprovalRequired" });
	});

	it("refuses after expiresAt with CliApprovalExpired", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await seedBoard(backend, "board@example.com");
		const { id } = await requestAs(backend, board.id, removeFor(board.id));
		await board.asWeb.mutation(api.cli.approvals.decide, {
			id,
			decision: "approve",
		});
		vi.setSystemTime(T0 + TTL_MS);
		const result = await consume(backend, {
			approvalId: id,
			personId: board.id,
		});
		expect(result.error).toEqual({ type: "CliApprovalExpired" });
	});

	it("a decision after expiresAt is refused as expired, not approved", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await seedBoard(backend, "board@example.com");
		const { id } = await requestAs(backend, board.id, removeFor(board.id));
		vi.setSystemTime(T0 + TTL_MS);
		await board.asWeb.mutation(api.cli.approvals.decide, {
			id,
			decision: "approve",
		});
		const result = await consume(backend, {
			approvalId: id,
			personId: board.id,
		});
		expect(result.error).toEqual({ type: "CliApprovalExpired" });
	});
});

describe("cli approvals: status and purge", () => {
	it("status answers the requester's own session only", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await seedBoard(backend, "board@example.com");
		const { id } = await requestAs(backend, board.id, removeFor(board.id));
		await board.asWeb.mutation(api.cli.approvals.decide, {
			id,
			decision: "approve",
		});
		const own = await asCli(backend, "board@example.com").query(
			api.cli.approvals.status,
			{ id }
		);
		expect(own).toEqual({
			state: "approved",
			expiresAt: T0 + TTL_MS,
			items: [{ label: "Remove a task: Test Person", status: "open" }],
		});
		expect(
			await asCli(backend, "board@example.com", "s2").query(
				api.cli.approvals.status,
				{ id }
			)
		).toBeNull();
	});

	it("status is null for a web caller and for another person", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await seedBoard(backend, "board@example.com");
		await seedBoard(backend, "other@example.com");
		const { id } = await requestAs(backend, board.id, removeFor(board.id));
		await board.asWeb.mutation(api.cli.approvals.decide, {
			id,
			decision: "approve",
		});
		expect(
			await board.asWeb.query(api.cli.approvals.status, { id })
		).toBeNull();
		expect(
			await asCli(backend, "other@example.com").query(
				api.cli.approvals.status,
				{ id }
			)
		).toBeNull();
	});

	it("purge deletes rows expired over a week ago and keeps recent ones", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await seedBoard(backend, "board@example.com");
		function row(expiresAt: number) {
			return {
				requesterPersonId: board.id,
				sessionId: SESSION,
				items: [],
				state: "expired" as const,
				createdAt: expiresAt - TTL_MS,
				expiresAt,
			};
		}
		const { old, recent } = await backend.run(async (context) => ({
			old: await context.db.insert(
				"cliApprovals",
				row(T0 - 8 * 24 * 60 * 60 * 1000)
			),
			recent: await context.db.insert(
				"cliApprovals",
				row(T0 - 2 * 24 * 60 * 60 * 1000)
			),
		}));
		await backend.mutation(internal.cli.approvals.purgeExpired, {});
		expect(await rowOf(backend, old)).toBeNull();
		expect(await rowOf(backend, recent)).not.toBeNull();
	});
});
