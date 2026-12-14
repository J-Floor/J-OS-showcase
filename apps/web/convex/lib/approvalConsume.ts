// The stored approval row as the pure machine sees it, and the one write that
// spends an open item. The machine has no clock: each call passes `now`.
import { err, ok, type Result } from "neverthrow";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

import type { ApprovalState, ItemStatus } from "./approvalMachine.ts";
import { transition } from "./approvalMachine.ts";
import type { CliError } from "./errors/cli.ts";

export type ApprovalRow = Doc<"cliApprovals">;
export type ApprovalItem = ApprovalRow["items"][number];

/** The machine state a stored row stands for. */
export function machineStateOf(row: ApprovalRow): ApprovalState {
	switch (row.state) {
		case "pending":
			return { kind: "pending", expiresAt: row.expiresAt };
		case "approved":
			return {
				kind: "approved",
				expiresAt: row.expiresAt,
				items: row.items.map((item): ItemStatus => item.status),
			};
		case "denied":
		case "expired":
		case "done":
			return { kind: row.state };
	}
}

/** The state a row shows at `now`: the stored state, with a passed expiry
 *  applied. Nothing writes `expired` on time, so readers always call this. */
export function effectiveStateOf(row: ApprovalRow, now: number): ApprovalState {
	return transition(
		machineStateOf(row),
		{ type: "tick", now },
		row.items.length
	);
}

/** An item with its card removed: the record data a decided or expired approval no longer keeps. */
export function withoutCard(
	item: ApprovalItem
): Omit<ApprovalItem, "cardJson"> {
	const kept = { ...item };
	delete kept.cardJson;
	return kept;
}

/** Ends the approvals a CLI session holds: pending ones, and approved ones with
 *  calls still open. Ending the session ends what it was granted, so nothing it
 *  was approved for stays spendable. Settled approvals keep their state. */
export async function expireSessionApprovals(
	context: MutationCtx,
	sessionId: string,
	now: number
): Promise<void> {
	const rows = await context.db
		.query("cliApprovals")
		.withIndex("by_sessionId", (range) => range.eq("sessionId", sessionId))
		.collect();
	for (const row of rows) {
		const state = machineStateOf(row);
		const next = transition(
			state,
			{ type: "revoke", now },
			row.items.length
		);
		if (next === state) continue;
		// An expired row keeps no record data, as a decided one does.
		await context.db.patch(
			row._id,
			next.kind === "expired"
				? { state: next.kind, items: row.items.map(withoutCard) }
				: { state: next.kind }
		);
	}
}

/** Index of the open item that matches the call, or -1. */
export function openItemIndex(
	items: readonly ApprovalItem[],
	command: string,
	argsJson: string
): number {
	return items.findIndex(
		(item) =>
			item.status === "open" &&
			item.command === command &&
			item.argsJson === argsJson
	);
}

export type ConsumeInput = {
	approvalId: Id<"cliApprovals">;
	sessionId: string;
	personId: Id<"people">;
	command: string;
	argsJson: string;
};

/** Spends the open item that matches `command` and `argsJson`, if this
 *  approval belongs to this person and session and has not expired. Ownership
 *  is checked first, so a foreign caller learns nothing about the row. The
 *  caller's handler throws on an err, which rolls the write back. */
export async function consumeApproval(
	context: MutationCtx,
	input: ConsumeInput
): Promise<Result<void, CliError>> {
	const row = await context.db.get(input.approvalId);
	if (
		row === null ||
		row.requesterPersonId !== input.personId ||
		row.sessionId !== input.sessionId
	)
		return err({ type: "CliApprovalRequired" });

	const now = Date.now();
	const state = effectiveStateOf(row, now);
	if (state.kind === "expired") return err({ type: "CliApprovalExpired" });
	if (state.kind === "done") return err({ type: "CliApprovalMismatch" });
	if (state.kind !== "approved") return err({ type: "CliApprovalRequired" });

	const index = openItemIndex(row.items, input.command, input.argsJson);
	if (index < 0) return err({ type: "CliApprovalMismatch" });

	const next = transition(
		machineStateOf(row),
		{ type: "useItem", index, now },
		row.items.length
	);
	const items = row.items.map((item, position) =>
		position === index ? { ...item, status: "used" as const } : item
	);
	await context.db.patch(row._id, { state: next.kind, items });
	return ok(undefined);
}
