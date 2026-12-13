// The CLI gate the builders run (lib/functions.ts). The gateCliCall rows check
// the gate alone. The builder rows build real functions and call each one's
// handler (`_handler`, the customized handler Convex runs), with a fake
// context that stands in for auth and the people table.
import { convexTest } from "convex-test";
import { getFunctionName } from "convex/server";
import { v } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { withAuthComponents } from "../test-stubs/authComponents.ts";

import { api, internal } from "./_generated/api";
import type { CliSpec } from "./lib/cliSpec.ts";
import {
	can,
	gateCliCall,
	gatedInHandler,
	publicEndpoint,
} from "./lib/functions.ts";
import { setPerkRequestStatus } from "./perkRequests.ts";
import { deletePerk } from "./perks.ts";
import schema from "./schema.ts";

// convex-test wants module paths from convex/; this file sits there.
const modules = import.meta.glob("./**/*.*s");

const SPEC: CliSpec = {
	command: "perks.decide",
	describe: "Decide a perk request.",
	whenToUse:
		"Use when a board member asks to approve or decline a perk request.",
	forbiddenArgs: ["force"],
};

type Identity = { subject: string; client?: string; sessionId?: string } | null;

/** Auth for the identity presented, and a people table holding one live
 *  board member, so requireCaller(...).toBeAmong passes for every identity that gets there. */
function fakeContext(identity: Identity) {
	const person = {
		_id: "people|board",
		authUserId: "user-1",
		tier: "board",
		stage: "active",
	};
	return {
		auth: { getUserIdentity: () => Promise.resolve(identity) },
		// The mutation builder wraps db, which binds each of these methods.
		db: {
			query: () => ({
				withIndex: () => ({ unique: () => Promise.resolve(person) }),
			}),
			get: () => Promise.resolve(null),
			insert: () => Promise.resolve("people|new"),
			patch: () => Promise.resolve(null),
			replace: () => Promise.resolve(null),
			delete: () => Promise.resolve(null),
			normalizeId: () => null,
			system: {},
			vars: {},
		},
		// The action gate asks callerRefusal; null means the tiers pass.
		runQuery: () => Promise.resolve(null),
	};
}

async function refusalOf(
	identity: Identity,
	spec: CliSpec | undefined,
	args: Record<string, unknown>
): Promise<string | null> {
	try {
		await gateCliCall(
			fakeContext(identity) as unknown as Parameters<
				typeof gateCliCall
			>[0],
			spec,
			args
		);
		return null;
	} catch (error) {
		return (error as { data: { code: string } }).data.code;
	}
}

const rows = [
	{
		name: "web caller, no spec",
		identity: { subject: "user-1", client: "web" },
		spec: undefined,
		args: {},
		expected: null,
	},
	{
		name: "cli caller, no spec",
		identity: { subject: "user-1", client: "cli" },
		spec: undefined,
		args: {},
		expected: "CliNotExposed",
	},
	{
		name: "cli caller, exposed",
		identity: { subject: "user-1", client: "cli" },
		spec: SPEC,
		args: {},
		expected: null,
	},
	{
		name: "cli caller, forbidden arg set",
		identity: { subject: "user-1", client: "cli" },
		spec: SPEC,
		args: { force: true },
		expected: "CliNotExposed",
	},
	{
		name: "cli caller, forbidden arg falsy",
		identity: { subject: "user-1", client: "cli" },
		spec: SPEC,
		args: { force: false },
		expected: null,
	},
	{
		name: "web caller, forbidden arg set",
		identity: { subject: "user-1", client: "web" },
		spec: SPEC,
		args: { force: true },
		expected: null,
	},
	{
		name: "signed out, exposed",
		identity: null,
		spec: SPEC,
		args: {},
		expected: null,
	},
] as const;

describe("gateCliCall", () => {
	it.each(rows)("$name", async ({ identity, spec, args, expected }) => {
		expect(await refusalOf(identity, spec, { ...args })).toBe(expected);
	});
});

type Kind =
	| "can-query"
	| "can-mutation"
	| "can-action"
	| "gatedInHandler"
	| "publicEndpoint";

type Callable = {
	_handler: (
		context: unknown,
		args: Record<string, unknown>
	) => Promise<unknown>;
};

/** A real function of one builder kind, with its handler spied on by the
 *  caller. `spec` is set only for the kinds that have `.viaCli()`. */
function build(
	kind: Kind,
	spec: CliSpec | undefined,
	handler: () => Promise<string>
): Callable {
	const definition = { args: { force: v.optional(v.boolean()) }, handler };
	switch (kind) {
		case "can-query": {
			const base = can("manage").the("Events");
			return (spec ? base.viaCli(spec) : base).asQuery(
				definition
			) as unknown as Callable;
		}
		case "can-mutation": {
			const base = can("manage").the("Events");
			return (spec ? base.viaCli(spec) : base).asMutation(
				definition
			) as unknown as Callable;
		}
		case "can-action": {
			const base = can("manage").the("Events");
			return (spec ? base.viaCli(spec) : base).asAction(
				definition
			) as unknown as Callable;
		}
		case "gatedInHandler":
			return (spec
				? gatedInHandler.viaCli(spec)
				: gatedInHandler
			).asQuery(definition) as unknown as Callable;
		case "publicEndpoint":
			return publicEndpoint.asQuery(definition) as unknown as Callable;
	}
}

/** Kinds with an `.viaCli()` step; publicEndpoint has none. */
const ANNOTATABLE: Kind[] = [
	"can-query",
	"can-mutation",
	"can-action",
	"gatedInHandler",
];
const ALL_KINDS: Kind[] = [...ANNOTATABLE, "publicEndpoint"];

const CLI: Identity = { subject: "user-1", client: "cli" };
const WEB: Identity = { subject: "user-1", client: "web" };
const NO_CLAIM: Identity = { subject: "user-1" };

const REACHED = "reached";

function builderRows() {
	const out: {
		name: string;
		kind: Kind;
		identity: Identity;
		spec: CliSpec | undefined;
		args: Record<string, unknown>;
		expected: string;
	}[] = [];
	for (const kind of ALL_KINDS) {
		out.push({
			name: `${kind}: cli, unannotated`,
			kind,
			identity: CLI,
			spec: undefined,
			args: {},
			expected: "CliNotExposed",
		});
		out.push({
			name: `${kind}: web, args ignored`,
			kind,
			identity: WEB,
			spec: undefined,
			args: { force: true },
			expected: REACHED,
		});
	}
	for (const kind of ANNOTATABLE) {
		out.push({
			name: `${kind}: cli, annotated, force set`,
			kind,
			identity: CLI,
			spec: SPEC,
			args: { force: true },
			expected: "CliNotExposed",
		});
		out.push({
			name: `${kind}: cli, annotated, force false`,
			kind,
			identity: CLI,
			spec: SPEC,
			args: { force: false },
			expected: REACHED,
		});
		out.push({
			name: `${kind}: web, annotated, force set`,
			kind,
			identity: WEB,
			spec: SPEC,
			args: { force: true },
			expected: REACHED,
		});
		out.push({
			name: `${kind}: no claim, annotated, force set`,
			kind,
			identity: NO_CLAIM,
			spec: SPEC,
			args: { force: true },
			expected: REACHED,
		});
	}
	return out;
}

describe("built functions run the CLI gate", () => {
	it.each(builderRows())(
		"$name",
		async ({ kind, identity, spec, args, expected }) => {
			let hasReached = false;
			const function_ = build(kind, spec, () => {
				hasReached = true;
				return Promise.resolve(REACHED);
			});
			const outcome = await function_
				._handler(fakeContext(identity), { ...args })
				.then(
					(result) =>
						hasReached
							? (result as string)
							: "returned without reaching the handler",
					(error: unknown) =>
						(error as { data: { code: string } }).data.code
				);
			expect(outcome).toBe(expected);
		}
	);
});

describe(".viaCli() stamps the spec on the function", () => {
	it("fails the build when a forbidden arg is not in the args validator", () => {
		expect(() =>
			can("manage")
				.the("Events")
				.viaCli({ ...SPEC, forbiddenArgs: ["nope"] })
				.asQuery({ args: {}, handler: () => Promise.resolve(null) })
		).toThrow('forbiddenArgs "nope" must name an arg');
	});

	it("sets cliSpec without adding it to the function's keys", () => {
		const built = can("manage")
			.the("Events")
			.viaCli(SPEC)
			.asQuery({
				args: { force: v.optional(v.boolean()) },
				handler: () => Promise.resolve(null),
			});
		expect(Reflect.get(built, "cliSpec")).toBe(SPEC);
		expect(Object.keys(built)).not.toContain("cliSpec");
	});

	it("leaves a function built without .viaCli() unstamped", () => {
		const built = can("manage")
			.the("Events")
			.asQuery({ args: {}, handler: () => Promise.resolve(null) });
		expect(Reflect.get(built, "cliSpec")).toBeUndefined();
	});
});

describe("approval on a mutation", () => {
	const CLI_SESSION: Identity = {
		subject: "user-1",
		client: "cli",
		sessionId: "session-1",
	};
	const OTHER_SESSION: Identity = {
		subject: "user-1",
		client: "cli",
		sessionId: "session-2",
	};
	const APPROVAL_ID = "cliApprovals|1";
	const APPROVAL_SPEC: CliSpec = {
		command: "perks.delete",
		describe: "Delete a perk.",
		whenToUse: "Use when the board retires a perk for good.",
		approval: ["delete"],
	};

	function approvalRow(overrides: Record<string, unknown> = {}) {
		return {
			_id: APPROVAL_ID,
			requesterPersonId: "people|board",
			sessionId: "session-1",
			state: "approved",
			createdAt: 0,
			expiresAt: Date.now() + 600_000,
			items: [
				{
					command: "perks.delete",
					argsJson: "{}",
					label: "Delete a perk.",
					status: "open",
				},
			],
			...overrides,
		};
	}

	/** A fake context whose `db.get` and `db.patch` read and write these rows. */
	function withApprovals(
		identity: Identity,
		rows: ReturnType<typeof approvalRow>[]
	) {
		const context = fakeContext(identity);
		const store = new Map<string, Record<string, unknown>>(
			rows.map((row) => [row._id, row])
		);
		return {
			...context,
			db: {
				...context.db,
				get: (id: string) => Promise.resolve(store.get(id) ?? null),
				patch: (id: string, fields: Record<string, unknown>) => {
					store.set(id, { ...store.get(id), ...fields });
					return Promise.resolve(null);
				},
			},
			rows: store,
		};
	}

	function outcome(run: () => Promise<unknown>): Promise<string> {
		return run().then(
			() => REACHED,
			(error: unknown) => (error as { data: { code: string } }).data.code
		);
	}

	function approvedFunction() {
		return build("can-mutation", APPROVAL_SPEC, () =>
			Promise.resolve(REACHED)
		);
	}

	const rows = [
		{
			name: "web call without an approval id passes",
			identity: WEB,
			rows: [approvalRow()],
			args: {},
			expected: REACHED,
		},
		{
			name: "web call with an approval id is refused",
			identity: WEB,
			rows: [approvalRow()],
			args: { approvalId: APPROVAL_ID },
			expected: "CliNotExposed",
		},
		{
			name: "cli call without an approval id is refused",
			identity: CLI_SESSION,
			rows: [approvalRow()],
			args: {},
			expected: "CliApprovalRequired",
		},
		{
			name: "cli call with an approved row passes",
			identity: CLI_SESSION,
			rows: [approvalRow()],
			args: { approvalId: APPROVAL_ID },
			expected: REACHED,
		},
		{
			name: "cli call with a pending row is refused",
			identity: CLI_SESSION,
			rows: [approvalRow({ state: "pending" })],
			args: { approvalId: APPROVAL_ID },
			expected: "CliApprovalRequired",
		},
		{
			name: "cli call from another session is refused",
			identity: OTHER_SESSION,
			rows: [approvalRow()],
			args: { approvalId: APPROVAL_ID },
			expected: "CliApprovalRequired",
		},
		{
			name: "cli call with no such row is refused",
			identity: CLI_SESSION,
			rows: [],
			args: { approvalId: APPROVAL_ID },
			expected: "CliApprovalRequired",
		},
		{
			name: "cli call with an expired row is refused",
			identity: CLI_SESSION,
			rows: [approvalRow({ expiresAt: 0 })],
			args: { approvalId: APPROVAL_ID },
			expected: "CliApprovalExpired",
		},
		{
			name: "cli call with another command's item is refused",
			identity: CLI_SESSION,
			rows: [
				approvalRow({
					items: [
						{
							command: "perks.decide",
							argsJson: "{}",
							label: "x",
							status: "open",
						},
					],
				}),
			],
			args: { approvalId: APPROVAL_ID },
			expected: "CliApprovalMismatch",
		},
		{
			name: "cli call with other args than the approved ones is refused",
			identity: CLI_SESSION,
			rows: [
				approvalRow({
					items: [
						{
							command: "perks.delete",
							argsJson: '{"perkId":"perks|a"}',
							label: "x",
							status: "open",
						},
					],
				}),
			],
			args: { approvalId: APPROVAL_ID },
			expected: "CliApprovalMismatch",
		},
		{
			name: "cli call with a spent row is refused",
			identity: CLI_SESSION,
			rows: [
				approvalRow({
					state: "done",
					items: [
						{
							command: "perks.delete",
							argsJson: "{}",
							label: "x",
							status: "used",
						},
					],
				}),
			],
			args: { approvalId: APPROVAL_ID },
			expected: "CliApprovalMismatch",
		},
	] as const;

	it.each(rows)(
		"$name",
		async ({ identity, rows: stored, args, expected }) => {
			const context = withApprovals(identity, [...stored]);
			expect(
				await outcome(() =>
					approvedFunction()._handler(context, { ...args })
				)
			).toBe(expected);
		}
	);

	it("spends the approval: the second call with the same id is refused", async () => {
		const context = withApprovals(CLI_SESSION, [approvalRow()]);
		const function_ = approvedFunction();
		expect(
			await outcome(() =>
				function_._handler(context, { approvalId: APPROVAL_ID })
			)
		).toBe(REACHED);
		expect(context.rows.get(APPROVAL_ID)?.state).toBe("done");
		expect(
			await outcome(() =>
				function_._handler(context, { approvalId: APPROVAL_ID })
			)
		).toBe("CliApprovalMismatch");
	});

	it("does not pass approvalId to the handler", async () => {
		let seen: Record<string, unknown> | undefined;
		const function_ = can("manage")
			.the("Events")
			.viaCli(APPROVAL_SPEC)
			.asMutation({
				args: {},
				handler: (_context, args) => {
					seen = args;
					return Promise.resolve(null);
				},
			}) as unknown as Callable;
		const context = withApprovals(CLI_SESSION, [approvalRow()]);
		await function_._handler(context, { approvalId: APPROVAL_ID });
		expect(seen).toEqual({});
	});
});

describe("the annotated perks functions", () => {
	it("deletePerk is a delete and setPerkRequestStatus a notify", () => {
		expect(Reflect.get(deletePerk, "cliSpec")).toMatchObject({
			command: "perks.delete",
			approval: ["delete"],
		});
		expect(Reflect.get(setPerkRequestStatus, "cliSpec")).toMatchObject({
			command: "perks.decide",
			approval: ["notify"],
		});
	});

	it("deletePerk refuses a CLI call that carries no approval", async () => {
		const context = fakeContext({
			subject: "user-1",
			client: "cli",
			sessionId: "session-1",
		});
		await expect(
			(deletePerk as unknown as Callable)._handler(context, {
				perkId: "perks|a",
			})
		).rejects.toMatchObject({
			data: { code: "CliApprovalRequired" },
		});
	});

	it("setPerkRequestStatus refuses a web call that sends an approval id", async () => {
		const context = fakeContext({ subject: "user-1", client: "web" });
		await expect(
			(setPerkRequestStatus as unknown as Callable)._handler(context, {
				requestId: "perkRequests|a",
				status: "granted",
				approvalId: "cliApprovals|1",
			})
		).rejects.toMatchObject({ data: { code: "CliNotExposed" } });
	});
});

/** A handler that does nothing: the build-time checks never call it. */
function noop() {
	return Promise.resolve(null);
}

describe("approvalWhenArgs is checked at build time", () => {
	const SPEC_BASE: CliSpec = {
		command: "perks.delete",
		describe: "Delete a perk.",
		whenToUse: "Use when the board retires a perk for good.",
		approval: ["delete"],
	};

	it("refuses an empty list", () => {
		expect(() =>
			can("manage")
				.the("Events")
				.viaCli({ ...SPEC_BASE, approvalWhenArgs: [] })
				.asMutation({
					args: { force: v.optional(v.boolean()) },
					handler: noop,
				})
		).toThrow(/approvalWhenArgs/);
	});

	it("refuses a name the function does not declare", () => {
		expect(() =>
			can("manage")
				.the("Events")
				.viaCli({ ...SPEC_BASE, approvalWhenArgs: ["force"] })
				.asMutation({ args: { perkId: v.string() }, handler: noop })
		).toThrow(/approvalWhenArgs/);
	});

	it("accepts a list of names the function declares", () => {
		expect(() =>
			can("manage")
				.the("Events")
				.viaCli({ ...SPEC_BASE, approvalWhenArgs: ["force"] })
				.asMutation({
					args: { force: v.optional(v.boolean()) },
					handler: noop,
				})
		).not.toThrow();
	});
});

describe("approval on an action", () => {
	const SESSION: Identity = {
		subject: "user-1",
		client: "cli",
		sessionId: "session-1",
	};
	const ACTION_SPEC: CliSpec = {
		command: "perks.decide",
		describe: "Decide a perk request.",
		whenToUse: "Use when a board member decides a perk request.",
		approval: ["notify"],
	};
	const APPROVAL_ID = "cliApprovals|1";
	const ARGS = { requestId: "perkRequests|a", status: "granted" };

	/** Runs the action as `identity`, with a `runMutation` spy that logs the
	 *  spend and a handler that logs itself, both into one `calls` order. */
	async function run(identity: Identity, args: Record<string, unknown>) {
		const calls: { name: string; reference?: unknown; input?: unknown }[] =
			[];
		const context = {
			...fakeContext(identity),
			runMutation: (reference: unknown, input: unknown) => {
				calls.push({ name: "runMutation", reference, input });
				return Promise.resolve(null);
			},
		};
		const function_ = can("manage")
			.the("Events")
			.viaCli(ACTION_SPEC)
			.asAction({
				args: {},
				handler: () => {
					calls.push({ name: "handler" });
					return Promise.resolve(REACHED);
				},
			}) as unknown as Callable;
		const outcome = await function_._handler(context, { ...args }).then(
			() => REACHED,
			(error: unknown) => (error as { data: { code: string } }).data.code
		);
		return { outcome, calls };
	}

	it("refuses a CLI call without an id before the handler", async () => {
		const { outcome, calls } = await run(SESSION, ARGS);
		expect(outcome).toBe("CliApprovalRequired");
		expect(calls).toEqual([]);
	});

	it("spends the approval through consume before the handler runs", async () => {
		const { outcome, calls } = await run(SESSION, {
			...ARGS,
			approvalId: APPROVAL_ID,
		});
		expect(outcome).toBe(REACHED);
		expect(calls.map((call) => call.name)).toEqual([
			"runMutation",
			"handler",
		]);
		expect(calls[0]?.input).toEqual({
			approvalId: APPROVAL_ID,
			sessionId: "session-1",
			subject: "user-1",
			command: "perks.decide",
			argsJson: '{"requestId":"perkRequests|a","status":"granted"}',
		});
		expect(getFunctionName(calls[0]?.reference as never)).toBe(
			"cli/approvals:consume"
		);
	});

	it("names the consume mutation the action calls", () => {
		expect(getFunctionName(internal.cli.approvals.consume)).toBe(
			"cli/approvals:consume"
		);
	});
});

describe("approval end to end on setPerkRequestStatus", () => {
	const T0 = Date.UTC(2026, 9, 29, 10, 0);
	const BOARD = "board@example.com";
	const BOARD_LOGIN = "login-board";
	const REQUESTER = "ada@example.com";
	const REQUESTER_LOGIN = "login-ada";

	beforeEach(() => {
		// The decision schedules a notification: fake timers keep it from
		// running after the test. SITE_URL builds the approve link.
		vi.useFakeTimers();
		vi.setSystemTime(T0);
		vi.stubEnv("SITE_URL", "https://app.example.com");
	});

	afterEach(() => {
		vi.unstubAllEnvs();
		vi.useRealTimers();
	});

	async function setup() {
		const backend = withAuthComponents(convexTest(schema, modules));
		const boardId = await backend.run((context) =>
			context.db.insert("people", {
				email: BOARD,
				firstName: "Bea",
				lastName: "Board",
				tier: "board",
				stage: "active",
				stageSince: T0,
				authUserId: BOARD_LOGIN,
			})
		);
		const requesterId = await backend.run((context) =>
			context.db.insert("people", {
				email: REQUESTER,
				firstName: "Ada",
				lastName: "Lovelace",
				tier: "member",
				stage: "active",
				stageSince: T0,
				authUserId: REQUESTER_LOGIN,
			})
		);
		const perkId = await backend.run((context) =>
			context.db.insert("perks", {
				partner: "Example Cloud",
				title: "Cloud credits",
				terms: "Credits for the first year.",
				category: "cloud",
				createdAt: T0,
				contactId: boardId,
			})
		);
		const requestId = await backend.run((context) =>
			context.db.insert("perkRequests", {
				perkId,
				personId: requesterId,
				requestedAt: T0,
				status: "requested",
				statusAt: T0,
			})
		);
		// The board member's web sign-in and the CLI session share one login.
		const asWeb = backend.withIdentity({
			subject: BOARD_LOGIN,
			email: BOARD,
		});
		const asCli = backend.withIdentity({
			subject: BOARD_LOGIN,
			email: BOARD,
			client: "cli",
			sessionId: "s1",
		});
		return { backend, requestId, asWeb, asCli };
	}

	it("runs request, approve, spend, refuse the replay, and web unchanged", async () => {
		const { backend, requestId, asWeb, asCli } = await setup();
		const args = { requestId, status: "granted" as const };

		const { id } = await asCli.mutation(api.cli.approvals.request, {
			items: [{ command: "perks.decide", args }],
		});
		await asWeb.mutation(api.cli.approvals.decide, {
			id,
			decision: "approve",
		});

		// The spend goes in a variable: the typed function args do not list
		// approvalId, which the builder adds at run time.
		const spend = { ...args, approvalId: id };
		await asCli.mutation(api.perkRequests.setPerkRequestStatus, spend);
		const after = await backend.run((context) => context.db.get(requestId));
		expect(after?.status).toBe("granted");

		await expect(
			asCli.mutation(api.perkRequests.setPerkRequestStatus, spend)
		).rejects.toMatchObject({ data: { code: "CliApprovalMismatch" } });

		await asWeb.mutation(api.perkRequests.setPerkRequestStatus, {
			requestId,
			status: "declined",
		});
		const declined = await backend.run((context) =>
			context.db.get(requestId)
		);
		expect(declined?.status).toBe("declined");
	});
});
