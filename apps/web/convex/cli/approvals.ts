// Approvals for CLI calls: a CLI asks for approval of the commands it wants to
// run, a signed-in board member approves or denies on the web, and the CLI's
// status call reports the result. Consuming an approval is in
// `lib/approvalConsume.ts`. The lines a held call shows are built in
// `cli/argumentLines.ts`, for both the request reply and the approve page.
import { invariant } from "@j-os/result";
import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { cliApproveUrl, siteUrl } from "../emails/urls.ts";
import { logActivity } from "../lib/activity/log.ts";
import {
	type ApprovalItem,
	type ApprovalRow,
	effectiveStateOf,
	machineStateOf,
	withoutCard,
} from "../lib/approvalConsume.ts";
import { transition } from "../lib/approvalMachine.ts";
import type { ArgumentLine } from "../lib/argumentLine.ts";
import { authSessionById, cliHostnameOf } from "../lib/authRecords.ts";
import {
	type CliSpec,
	canonicalArgsJson,
	cliArgsDecision,
	cliSessionOf,
	effectLabelOf,
	effectSentenceOf,
	APPROVAL_ID_ARG,
	needsApproval,
	RESULT_TARGET,
} from "../lib/cliSpec.ts";
import { APPROVAL_BATCH_MAX } from "../lib/constants.ts";
import { can, internalMutation, spendCliApproval } from "../lib/functions.ts";
import { refuse } from "../lib/result.ts";

import { heldLinesOf, type References, referencesOf } from "./argumentLines.ts";
import {
	type ApprovalCommand,
	type CommandLookup,
	commandEntry,
} from "./commandRegistry.ts";
import {
	heldCardOf,
	cardJsonOf,
	cardOfJson,
	type PageCardRecord,
	pageRecordsOf,
} from "./heldCard.ts";
import { HELD_CARD_SPECS } from "./heldCards/index.ts";

const APPROVAL_TTL_MS = 600_000;
const PURGE_AFTER_MS = 604_800_000;
const PURGE_BATCH = 200;

/** Who is asking: the requester's person row and the CLI session it runs in. */
export type Requester = { personId: Id<"people">; sessionId: string };

export type RequestItem = { command: string; args: Record<string, unknown> };

/** The record a held call is about, as its label: a create's row label arg (the title of the task it
 *  makes), or the current name of the record an id arg names (a write by id). The entity noun when the
 *  call names no record a label can read from. */
function labelFor(
	entry: ApprovalCommand,
	references: References,
	args: Record<string, unknown>
): string {
	const { target } = entry.spec;
	if (target === RESULT_TARGET) {
		const named =
			entry.rowLabel === undefined ? undefined : args[entry.rowLabel];
		return typeof named === "string" && named.trim() !== ""
			? named
			: entry.spec.entity;
	}
	const names = (references.get(target) ?? []).map(
		(reference) => reference.name
	);
	return names.length === 0 ? entry.spec.entity : names.join(", ");
}

/** What the CLI gets back for a request: the approval, and per requested call,
 *  its label, what approving it does, and its lines, in request order. */
export type RequestResult = {
	id: Id<"cliApprovals">;
	url: string;
	expiresAt: number;
	items: { label: string; effect: string; lines: ArgumentLine[] }[];
};

/** Whether a call names an arg its command does not declare. The approval id is the call's own
 *  argument, so it is never undeclared. A held call reads only declared args from its record. */
function undeclaredArgumentOf(
	entry: ApprovalCommand,
	args: Record<string, unknown>
): boolean {
	return Object.keys(args).some(
		(key) => key !== APPROVAL_ID_ARG && !Object.hasOwn(entry.fields, key)
	);
}

/** Writes the approval row for these calls. Refuses the whole request when
 *  any call's command is unknown, has no approval, or carries a forbidden arg. */
export async function requestHandler(
	context: MutationCtx,
	args: { items: RequestItem[] },
	deps: { lookup: CommandLookup; requester: Requester }
): Promise<RequestResult> {
	if (args.items.length < 1 || args.items.length > APPROVAL_BATCH_MAX)
		refuse({ type: "CliBatchInvalid" });

	const items: ApprovalItem[] = [];
	const results: RequestResult["items"] = [];
	for (const item of args.items) {
		const entry = deps.lookup(item.command);
		if (
			entry === undefined ||
			!needsApproval(entry.spec) ||
			cliArgsDecision(entry.spec, item.args) === "forbidden" ||
			undeclaredArgumentOf(entry, item.args)
		)
			refuse({ type: "CliNotExposed" });
		const references = await referencesOf(context, entry, item.args);
		const label = labelFor(entry, references, item.args);
		const held = await heldLinesOf(context, entry, item.args, references);
		const card = await heldCardOf(
			context,
			entry,
			item.args,
			HELD_CARD_SPECS[item.command]
		);
		items.push({
			command: item.command,
			argsJson: canonicalArgsJson(item.args),
			label,
			status: "open",
			cardJson: cardJsonOf(card),
		});
		results.push({ label, effect: held.effect, lines: held.lines });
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
		items: results,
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

type GroupItem = {
	label: string;
	effect: string;
	records: PageCardRecord[];
};

type Group = {
	command: string;
	/** The imperative verb a heading reads with, and the entity noun: `Create` `task`. */
	action: string;
	entity: string;
	/** The batch section's short label: what the call does. */
	effectLabel: string;
	items: GroupItem[];
};

/** One group's entry for a command: its action and entity, what a batch section says it does. */
function groupFor(command: string, spec: CliSpec | undefined): Group {
	return {
		command,
		action: spec?.action ?? "",
		entity: spec?.entity ?? "",
		effectLabel: spec === undefined ? "" : effectLabelOf(spec),
		items: [],
	};
}

/** The approve page's sections: one per command, in the order the request gave them. */
function groupsOf(
	items: readonly ApprovalItem[],
	lookup: CommandLookup
): Group[] {
	const groups = new Map<string, Group>();
	for (const item of items) {
		const spec: CliSpec | undefined = lookup(item.command)?.spec;
		const group = groups.get(item.command) ?? groupFor(item.command, spec);
		group.items.push({
			label: item.label,
			effect: spec === undefined ? "" : effectSentenceOf(spec),
			records:
				item.cardJson === undefined
					? []
					: pageRecordsOf(cardOfJson(item.cardJson), items.length),
		});
		groups.set(item.command, group);
	}
	return [...groups.values()];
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
		// A decided row keeps no record data: the page shows only the end state from here on.
		const decided = row.items.map(withoutCard);
		const items =
			next.kind === "approved"
				? decided.map((item, index) => ({
						...item,
						status: next.items[index] ?? item.status,
					}))
				: decided;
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
		entity: "approval",
		done: "requested",
		action: "request",
		target: "none",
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
		entity: "approval",
		done: "shown",
		action: "check",
		target: "none",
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
