import { invariant } from "@j-os/result";
// Approvals for CLI calls: a CLI asks for approval of the commands it wants to
// run, a signed-in board member approves or denies on the web, and the CLI's
// status call reports the result. Consuming an approval is in
// `lib/approvalConsume.ts`.
import {
	convexToJson,
	type JSONValue,
	jsonToConvex,
	type Value,
	v,
} from "convex/values";

import { internal } from "../_generated/api";
import type { Id, TableNames } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { cliApproveUrl, siteUrl } from "../emails/urls.ts";
import { logActivity } from "../lib/activity/log.ts";
import {
	type ApprovalItem,
	type ApprovalRow,
	effectiveStateOf,
	machineStateOf,
} from "../lib/approvalConsume.ts";
import { transition } from "../lib/approvalMachine.ts";
import { authSessionById, cliHostnameOf } from "../lib/authRecords.ts";
import {
	type CliSpec,
	type ApprovalCategory,
	canonicalArgsJson,
	cliArgsDecision,
	cliSessionOf,
	needsApproval,
} from "../lib/cliSpec.ts";
import { APPROVAL_BATCH_MAX } from "../lib/constants.ts";
import { can, internalMutation, spendCliApproval } from "../lib/functions.ts";
import { labelOf } from "../lib/names.ts";
import { refuse } from "../lib/result.ts";

import {
	type ApprovalCommand,
	type CommandLookup,
	commandEntry,
	idArgumentNamesOf,
} from "./commandRegistry.ts";

const APPROVAL_TTL_MS = 600_000;
const LONG_VALUE_CHARS = 200;
const PURGE_AFTER_MS = 604_800_000;
const PURGE_BATCH = 200;

/** The effect line a board member reads for each approval category. */
const EFFECT_LINES: Record<ApprovalCategory, string> = {
	delete: "Permanently deletes data.",
	notify: "Emails or pushes to members.",
	access: "Changes who can get in.",
};

/** Who is asking: the requester's person row and the CLI session it runs in. */
export type Requester = { personId: Id<"people">; sessionId: string };

export type RequestItem = { command: string; args: Record<string, unknown> };

/** The display name of the document one id names. A malformed or deleted id
 *  reads as the id itself. */
async function nameOfId(
	context: MutationCtx,
	table: TableNames,
	value: string
): Promise<string> {
	const id = context.db.normalizeId(table, value);
	const doc = id === null ? null : await context.db.get(id);
	return doc === null ? value : labelOf(doc, value);
}

/** The label a board member reads: the command's description, then the
 *  names of the documents its id args point at, list args included. */
async function labelFor(
	context: MutationCtx,
	entry: ApprovalCommand,
	args: Record<string, unknown>
): Promise<string> {
	const names: string[] = [];
	const idArgumentEntries = Object.entries(entry.idArgs ?? {});
	for (const [argumentName, table] of idArgumentEntries) {
		const value = args[argumentName];
		if (typeof value === "string")
			names.push(await nameOfId(context, table, value));
	}
	const idListArgumentEntries = Object.entries(entry.idListArgs ?? {});
	for (const [argumentName, table] of idListArgumentEntries) {
		const value = args[argumentName];
		if (!Array.isArray(value)) continue;
		for (const element of value) {
			if (typeof element === "string")
				names.push(await nameOfId(context, table, element));
		}
	}
	return names.length === 0
		? entry.spec.describe
		: `${entry.spec.describe}: ${names.join(", ")}`;
}

/** Writes the approval row for these calls. Refuses the whole request when
 *  any call's command is unknown, has no approval, or carries a forbidden arg. */
export async function requestHandler(
	context: MutationCtx,
	args: { items: RequestItem[] },
	deps: { lookup: CommandLookup; requester: Requester }
): Promise<{ id: Id<"cliApprovals">; url: string; expiresAt: number }> {
	if (args.items.length < 1 || args.items.length > APPROVAL_BATCH_MAX)
		refuse({ type: "CliBatchInvalid" });

	const items: ApprovalItem[] = [];
	for (const item of args.items) {
		const entry = deps.lookup(item.command);
		if (
			entry === undefined ||
			!needsApproval(entry.spec) ||
			cliArgsDecision(entry.spec, item.args) === "forbidden"
		)
			refuse({ type: "CliNotExposed" });
		items.push({
			command: item.command,
			argsJson: canonicalArgsJson(item.args),
			label: await labelFor(context, entry, item.args),
			status: "open",
		});
	}

	const now = Date.now();
	const id = await context.db.insert("cliApprovals", {
		requesterPersonId: deps.requester.personId,
		sessionId: deps.requester.sessionId,
		items,
		state: "pending",
		createdAt: now,
		expiresAt: now + APPROVAL_TTL_MS,
	});
	return {
		id,
		url: cliApproveUrl(id),
		expiresAt: now + APPROVAL_TTL_MS,
	};
}

/** The row an id names when the viewer requested it, or null. A malformed id
 *  and an id that is not the viewer's read the same. */
async function ownRow(
	context: QueryCtx | MutationCtx,
	id: string,
	viewerId: Id<"people">
): Promise<ApprovalRow | null> {
	const rowId = context.db.normalizeId("cliApprovals", id);
	if (rowId === null) return null;
	const row = await context.db.get(rowId);
	return row?.requesterPersonId === viewerId ? row : null;
}

/** One argument as the approve page shows it. `isLong` marks a value the page
 *  shows as a block: over LONG_VALUE_CHARS characters, or with a newline. */
export type ArgumentLine = { key: string; value: string; isLong: boolean };

/** A value as text: strings as they are, scalars via String, and arrays or
 *  objects as compact JSON in the Convex wire form. */
function formatValue(value: Value): string {
	if (typeof value === "string") return value;
	if (value === null || typeof value !== "object") return String(value);
	return JSON.stringify(convexToJson(value));
}

/** The args a board member reads for one item: every argument except the
 *  call's own `approvalId` and the id args (scalar or list), which the label
 *  already names. */
function argumentLinesOf(
	argsJson: string,
	entry: ApprovalCommand | undefined
): ArgumentLine[] {
	const args = jsonToConvex(JSON.parse(argsJson) as JSONValue) as Record<
		string,
		Value
	>;
	const idArgs = idArgumentNamesOf(entry);
	return Object.entries(args)
		.filter(([key]) => !idArgs.includes(key))
		.map(([key, value]) => {
			const text = formatValue(value);
			return {
				key,
				value: text,
				isLong: text.length > LONG_VALUE_CHARS || text.includes("\n"),
			};
		});
}

type GroupItem = { label: string; args: ArgumentLine[] };

type Group = {
	command: string;
	describe: string;
	effect: string;
	items: GroupItem[];
};

function groupsOf(
	items: readonly ApprovalItem[],
	lookup: CommandLookup
): Group[] {
	const groups = new Map<string, Group>();
	for (const item of items) {
		const entry = lookup(item.command);
		const group = groups.get(item.command) ?? {
			command: item.command,
			describe: entry?.spec.describe ?? item.command,
			effect: effectOf(entry?.spec),
			items: [],
		};
		group.items.push({
			label: item.label,
			args: argumentLinesOf(item.argsJson, entry),
		});
		groups.set(item.command, group);
	}
	return [...groups.values()];
}

function effectOf(spec: CliSpec | undefined): string {
	return (spec?.approval ?? [])
		.map((category) => EFFECT_LINES[category])
		.join(" ");
}

/** The hostname of the CLI login whose session is `sessionId`, or null when none is found. */
async function hostnameOf(
	context: QueryCtx,
	sessionId: string
): Promise<string | null> {
	const session = await authSessionById(context, sessionId);
	return session === null ? null : cliHostnameOf(session);
}

/** What the approve page shows, for the requester only; null otherwise. */
export async function pageHandler(
	context: QueryCtx,
	args: { id: string; viewerId: Id<"people"> },
	lookup: CommandLookup
) {
	const row = await ownRow(context, args.id, args.viewerId);
	if (row === null) return null;
	const count = row.items.length;
	const now = Date.now();
	return {
		title: `Approve ${count} command-line ${count === 1 ? "action" : "actions"}?`,
		createdAt: row.createdAt,
		expiresAt: row.expiresAt,
		state: effectiveStateOf(row, now).kind,
		hostname: await hostnameOf(context, row.sessionId),
		groups: groupsOf(row.items, lookup),
	};
}

/** The distinct command ids a request holds, joined: the log's label for it. */
function commandsOf(items: readonly ApprovalItem[]): string {
	return [...new Set(items.map((item) => item.command))].join(", ");
}

/** Approves or denies a pending request, for the requester only. Returns the
 *  state the approval is in after the decision, or null for another caller. */
export async function decideHandler(
	context: MutationCtx,
	args: { id: string; decision: "approve" | "deny" },
	viewerId: Id<"people">
) {
	const row = await ownRow(context, args.id, viewerId);
	if (row === null) return null;
	const now = Date.now();
	const state = machineStateOf(row);
	const event =
		args.decision === "approve"
			? ({ type: "approve", now } as const)
			: ({ type: "deny", now } as const);
	const next = transition(state, event, row.items.length);
	if (next !== state) {
		const items =
			next.kind === "approved"
				? row.items.map((item, index) => ({
						...item,
						status: next.items[index] ?? item.status,
					}))
				: row.items;
		await context.db.patch(row._id, { state: next.kind, items });
		const label = commandsOf(row.items);
		if (next.kind === "approved")
			await logActivity(context, {
				kind: "cli.command_approved",
				actorId: viewerId,
				personId: viewerId,
				label,
				details: { type: "none" },
			});
		if (next.kind === "denied")
			await logActivity(context, {
				kind: "cli.command_denied",
				actorId: viewerId,
				personId: viewerId,
				label,
				details: { type: "none" },
			});
	}
	return { state: next.kind };
}

/** The status the CLI polls: the state and each call's status, for the
 *  requester in the session that asked. Null for anyone else. */
export async function statusHandler(
	context: QueryCtx,
	args: { id: string; viewerId: Id<"people">; sessionId: string }
) {
	const row = await ownRow(context, args.id, args.viewerId);
	if (row === null || row.sessionId !== args.sessionId) return null;
	return {
		state: effectiveStateOf(row, Date.now()).kind,
		expiresAt: row.expiresAt,
		items: row.items.map((item) => ({
			label: item.label,
			status: item.status,
		})),
	};
}

const CLI_ONLY_REFUSAL = { type: "CliNotExposed" } as const;

export const request = can("manage")
	.the("Cli")
	.viaCli({
		command: "_approval.request",
		describe: "Ask a board member to approve these commands.",
		whenToUse:
			"Use when a command needs a board member's approval before it can run.",
		approval: [],
	})
	.asMutation({
		args: {
			items: v.array(
				v.object({
					command: v.string(),
					args: v.record(v.string(), v.any()),
				})
			),
		},
		handler: async (context, args) => {
			const identity = await context.auth.getUserIdentity();
			const sessionId = cliSessionOf(identity);
			if (sessionId === null) refuse(CLI_ONLY_REFUSAL);
			const site = siteUrl();
			invariant(
				site !== "",
				"SITE_URL is not set: the approval link would be relative."
			);
			return requestHandler(context, args, {
				lookup: commandEntry,
				requester: { personId: context.viewer._id, sessionId },
			});
		},
	});

export const forPage = can("manage")
	.the("Cli")
	.asQuery({
		args: { id: v.string() },
		handler: (context, args) =>
			pageHandler(
				context,
				{ id: args.id, viewerId: context.viewer._id },
				commandEntry
			),
	});

export const decide = can("manage")
	.the("Cli")
	.asMutation({
		args: {
			id: v.string(),
			decision: v.union(v.literal("approve"), v.literal("deny")),
		},
		handler: (context, args) =>
			decideHandler(context, args, context.viewer._id),
	});

export const status = can("manage")
	.the("Cli")
	.viaCli({
		command: "_approval.status",
		describe: "Check whether a requested approval has been decided.",
		whenToUse:
			"Use after asking for an approval, to see whether a board member approved it.",
	})
	.asQuery({
		args: { id: v.string() },
		handler: async (context, args) => {
			const identity = await context.auth.getUserIdentity();
			const sessionId = cliSessionOf(identity);
			if (sessionId === null) return null;
			return statusHandler(context, {
				id: args.id,
				viewerId: context.viewer._id,
				sessionId,
			});
		},
	});

/** Deletes approvals that expired a week ago, a batch at a time. A full batch
 *  reschedules itself; deleting rows is what makes the next batch shorter. */
export const purgeExpired = internalMutation({
	args: {},
	handler: async (context) => {
		const cutoff = Date.now() - PURGE_AFTER_MS;
		const rows = await context.db
			.query("cliApprovals")
			.withIndex("by_expiresAt", (range) => range.lt("expiresAt", cutoff))
			.take(PURGE_BATCH);
		for (const row of rows) await context.db.delete(row._id);
		if (rows.length === PURGE_BATCH)
			await context.scheduler.runAfter(
				0,
				internal.cli.approvals.purgeExpired,
				{}
			);
	},
});

/** Spends one approval for an action's CLI call. The action runs this before
 *  its own handler, so the spend is not rolled back when the handler fails. */
export const consume = internalMutation({
	args: {
		approvalId: v.id("cliApprovals"),
		sessionId: v.string(),
		subject: v.string(),
		command: v.string(),
		argsJson: v.string(),
	},
	handler: async (context, args) => {
		await spendCliApproval(context, args);
		return null;
	},
});
