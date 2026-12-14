// The server's answers to a held request and to a status poll, read into the shapes this CLI works
// with. An answer this CLI cannot read is refused, never guessed at.
import type { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { err, ok, Result, ResultAsync } from "neverthrow";

import type { ApprovalStatus, HeldItem, ServerItem, ServerState } from "./approvalMachine.ts";
import { CliError } from "./cliError.ts";
import { EXIT_FAILED } from "./exitCodes.ts";
import { isPlainObject } from "./guards.ts";
import type { NamedLine } from "./present.ts";
import { callFailure } from "./serverError.ts";

const REQUEST_FUNCTION = "cli/approvals:request";
const STATUS_FUNCTION = "cli/approvals:status";
const UNREADABLE_STATUS = "J-OS sent an approval this CLI cannot read.";
const UNREADABLE_REQUEST =
	"J-OS sent an approval request this CLI cannot read.";
const SERVER_STATES: readonly string[] = [
	"pending",
	"approved",
	"denied",
	"expired",
	"done",
];
const ITEM_STATES: readonly string[] = ["open", "used"];

/** One held call as the server names it for the approver: its label, the sentence of what approving it does, and its lines. */
export type RequestedCall = { label: string; effect: string | undefined; lines: NamedLine[] };

/** A held request as the server stored it: its id, the page the approver opens, when it expires, and its calls. */
export type Requested = {
	id: string;
	url: string;
	expiresAtMs: number;
	calls: RequestedCall[];
};

/** A failure the CLI reports itself, with the usual exit code. */
export function failure(message: string): CliError {
	return new CliError(message, EXIT_FAILED);
}

function isServerItemShape(
	value: unknown
): value is { label: string; status: string } {
	return (
		isPlainObject(value) &&
		typeof value.label === "string" &&
		typeof value.status === "string" &&
		ITEM_STATES.includes(value.status)
	);
}

function parseServerItem(value: unknown): ServerItem | undefined {
	if (!isServerItemShape(value)) return undefined;
	return { label: value.label, status: value.status as ServerItem["status"] };
}

/** The server's status as this CLI reads it. Null: J-OS has no such approval for this login. */
function parseStatus(value: unknown): Result<ApprovalStatus | null, CliError> {
	if (value === null) return ok(null);
	if (
		!isPlainObject(value) ||
		typeof value.state !== "string" ||
		!SERVER_STATES.includes(value.state) ||
		!Array.isArray(value.items)
	)
		return err(failure(UNREADABLE_STATUS));
	const items = value.items.map(parseServerItem);
	if (items.some((item) => item === undefined))
		return err(failure(UNREADABLE_STATUS));
	return ok({
		state: value.state as ServerState,
		items: items as ServerItem[],
	});
}

function isNamedLine(value: unknown): value is NamedLine {
	return (
		isPlainObject(value) &&
		typeof value.key === "string" &&
		typeof value.label === "string" &&
		typeof value.kind === "string" &&
		typeof value.value === "string" &&
		typeof value.isDefault === "boolean" &&
		typeof value.isLong === "boolean" &&
		(value.before === undefined || typeof value.before === "string")
	);
}

function parseRequestedCall(value: unknown): RequestedCall | undefined {
	if (
		!isPlainObject(value) ||
		typeof value.label !== "string" ||
		(value.effect !== undefined && typeof value.effect !== "string") ||
		!Array.isArray(value.lines) ||
		!value.lines.every(isNamedLine)
	)
		return undefined;
	return { label: value.label, effect: value.effect, lines: value.lines };
}

function parseRequested(value: unknown): Result<Requested, CliError> {
	if (
		!isPlainObject(value) ||
		typeof value.id !== "string" ||
		typeof value.url !== "string" ||
		typeof value.expiresAt !== "number" ||
		!Array.isArray(value.items)
	)
		return err(failure(UNREADABLE_REQUEST));
	const calls = value.items.map(parseRequestedCall);
	if (calls.some((call) => call === undefined)) return err(failure(UNREADABLE_REQUEST));
	return ok({
		id: value.id,
		url: value.url,
		expiresAtMs: value.expiresAt,
		calls: calls as RequestedCall[],
	});
}

/** Stores the held calls on the server and reads back the approval it opened. */
export async function requestApproval(
	client: ConvexHttpClient,
	items: readonly HeldItem[]
): Promise<Result<Requested, CliError>> {
	const reply = await ResultAsync.fromPromise(
		client.mutation(
			makeFunctionReference<"mutation">(REQUEST_FUNCTION),
			{ items: [...items] }
		),
		callFailure
	);
	if (reply.isErr()) return err(reply.error);
	return parseRequested(reply.value);
}

/** One approval's state and each call's status, as the server has them now. */
export async function fetchStatus(
	client: ConvexHttpClient,
	id: string
): Promise<Result<ApprovalStatus | null, CliError>> {
	const reply = await ResultAsync.fromPromise(
		client.query(makeFunctionReference<"query">(STATUS_FUNCTION), {
			id,
		}),
		callFailure
	);
	if (reply.isErr()) return err(reply.error);
	return parseStatus(reply.value);
}
