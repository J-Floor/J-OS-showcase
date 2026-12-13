/* oxlint-disable max-lines -- one held-command flow: request, poll, record and print share the held request, so a split would scatter it */
// Held commands: ask a board member, wait for the decision, then run the approved calls.
// approvalMachine.ts decides what happens next; this file makes the requests, keeps the
// record, prints, and feeds the results back in as events.
import type { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { err, ok, Result, ResultAsync } from "neverthrow";

import {
	type ApprovalEvent,
	type ApprovalState,
	type ApprovalStatus,
	DONE_MESSAGE,
	doneOutcomes,
	type HeldItem,
	type ItemOutcome,
	type Running,
	type ServerItem,
	type ServerState,
	transition,
	type Waiting,
} from "./approvalMachine.ts";
import {
	type ItemRunner,
	listrRunner,
	outcomeLine,
	plainRunner,
} from "./approvalProgress.ts";
import { isApprovalId, loadRecord, saveRecord } from "./approvalRecord.ts";
import { CliError, usageError } from "./cliError.ts";
import { EXIT_APPROVAL_NEEDED, EXIT_FAILED, EXIT_OK } from "./exitCodes.ts";
import { failureNext, typedLine } from "./failure.ts";
import { isPlainObject } from "./guards.ts";
import { nextLine } from "./help.ts";
import {
	type CliCommand,
	type CliManifest,
	needsApproval,
} from "./manifest.ts";
import { CLI_NAME } from "./names.ts";
import { type Outcome, printable } from "./output.ts";
import { callFailure } from "./serverError.ts";
import { zurichIso, zurichTime } from "./time.ts";

const APPROVAL_COMMAND = "approval";
export const WAIT_VERB = "wait";
const SHOW_VERB = "show";
const POLL_INTERVAL_MS = 2_000;
const REQUEST_FUNCTION = "cli/approvals:request";
const STATUS_FUNCTION = "cli/approvals:status";
const APPROVAL_ID_ARG = "approvalId";
const BLOCK_HEADING = "◆ Approval needed · nothing ran yet";
const WAITING_LINE =
	"Waiting for a board member to approve in the browser. Ctrl-C stops waiting.";
const ID_LINE_PREFIX = "approval id: ";
const DENIED_LINE = "Denied by you. Nothing ran.";
const EXPIRED_LINE = "Approval expired. Nothing ran.";
const STDIN_FLAG = "--stdin";
const STDIN_RERUN_LINE = "Re-pipe the same input to the rerun.";
const ROOT_HELP_WORDS = ["--help"];
const NO_COMMAND_MESSAGE = "This CLI no longer has this command.";
const LOST_MESSAGE = "J-OS does not know this approval for this login.";
const BAD_ID_MESSAGE = "That is not an approval id.";
const MISSING_ID_MESSAGE =
	"needs the approval id that the held command printed.";
const UNREADABLE_STATUS = "J-OS sent an approval this CLI cannot read.";
const UNREADABLE_REQUEST =
	"J-OS sent an approval request this CLI cannot read.";
const STOPPED_EARLY = "The approval stopped before its calls finished.";
const SUMMARY_SEPARATOR = " · ";
const JSON_INDENT = 2;
const SERVER_STATES: readonly string[] = [
	"pending",
	"approved",
	"denied",
	"expired",
	"done",
];
const ITEM_STATES: readonly string[] = ["open", "used"];

/** The app's inputs for one run. The router supplies the real ones; tests supply fakes. */
export type ApprovalDeps = {
	client: ConvexHttpClient;
	manifest: CliManifest;
	home: string;
	tty: boolean;
	json: boolean;
	now: () => number;
	sleep: (ms: number) => Promise<void>;
	/** Writes one line straight to the terminal. Used in a TTY only. */
	live: (line: string) => void;
	/** Runs one approved call. Throws when the call fails. */
	call: (
		entry: CliCommand,
		args: Record<string, unknown>
	) => Promise<unknown>;
	/** Overrides how the calls run. Defaults to a live list in a TTY, plain lines otherwise. */
	runItems?: ItemRunner;
};

/** A held request: the calls, the title line of its block, and the command words as typed. */
type HeldRequest = {
	items: HeldItem[];
	title: string;
	argv: readonly string[];
};

type Requested = { id: string; url: string; expiresAtMs: number };
type Expired = Extract<ApprovalState, { kind: "expired" }>;

function failure(message: string): CliError {
	return new CliError(message, EXIT_FAILED);
}

/** The command to run again as typed. Nothing stored (an empty argv) points at the root help. */
function rerunLine(argv: readonly string[]): string {
	return typedLine(argv.length === 0 ? ROOT_HELP_WORDS : argv);
}

function waitCommand(id: string): string {
	return `${CLI_NAME} ${APPROVAL_COMMAND} ${WAIT_VERB} ${id}`;
}

function showCommand(id: string): string {
	return `${CLI_NAME} ${APPROVAL_COMMAND} ${SHOW_VERB} ${id}`;
}

/** The words of `jfloor approval <verb> <id>`, as a failure retry echoes them. */
function approvalArgv(verb: string, id: string): string[] {
	return [APPROVAL_COMMAND, verb, id];
}

/** The lines that tell a person how to run an expired request again. */
function rerunLines(argv: readonly string[]): string[] {
	const next = nextLine([rerunLine(argv)]);
	return argv.includes(STDIN_FLAG) ? [STDIN_RERUN_LINE, next] : [next];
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

function parseRequested(value: unknown): Result<Requested, CliError> {
	if (
		!isPlainObject(value) ||
		typeof value.id !== "string" ||
		typeof value.url !== "string" ||
		typeof value.expiresAt !== "number"
	)
		return err(failure(UNREADABLE_REQUEST));
	return ok({ id: value.id, url: value.url, expiresAtMs: value.expiresAt });
}

async function requestApproval(
	deps: ApprovalDeps,
	items: readonly HeldItem[]
): Promise<Result<Requested, CliError>> {
	const reply = await ResultAsync.fromPromise(
		deps.client.mutation(
			makeFunctionReference<"mutation">(REQUEST_FUNCTION),
			{ items: [...items] }
		),
		callFailure
	);
	if (reply.isErr()) return err(reply.error);
	return parseRequested(reply.value);
}

async function fetchStatus(
	deps: ApprovalDeps,
	id: string
): Promise<Result<ApprovalStatus | null, CliError>> {
	const reply = await ResultAsync.fromPromise(
		deps.client.query(makeFunctionReference<"query">(STATUS_FUNCTION), {
			id,
		}),
		callFailure
	);
	if (reply.isErr()) return err(reply.error);
	return parseStatus(reply.value);
}

/** A lost approval: its `next:` reruns the held command, since the approval cannot be waited on again. */
function lostError(heldArgv: readonly string[]): CliError {
	return new CliError(LOST_MESSAGE, EXIT_FAILED, {
		next: [rerunLine(heldArgv)],
	});
}

/** One poll, as the machine's event: the answer, a null answer (no such approval), or the failed call. */
async function pollEvent(
	deps: ApprovalDeps,
	id: string,
	heldArgv: readonly string[]
): Promise<ApprovalEvent> {
	const status = await fetchStatus(deps, id);
	const nowMs = deps.now();
	if (status.isErr())
		return { type: "pollFailed", error: status.error, nowMs };
	if (status.value === null)
		return { type: "lost", error: lostError(heldArgv) };
	return { type: "polled", status: status.value, nowMs };
}

/**
 * Polls every POLL_INTERVAL_MS until the approval leaves `waiting`. The first poll always comes first:
 * the server's answer decides, and the local deadline only ends the polling (see the machine).
 */
async function waitForDecision(
	start: Waiting,
	deps: ApprovalDeps
): Promise<ApprovalState> {
	let current: ApprovalState = start;
	while (current.kind === "waiting") {
		current = transition(
			current,
			await pollEvent(deps, start.id, start.argv)
		);
		if (current.kind === "waiting") await deps.sleep(POLL_INTERVAL_MS);
	}
	return current;
}

async function callItem(
	deps: ApprovalDeps,
	id: string,
	item: HeldItem | undefined,
	label: string
): Promise<ItemOutcome> {
	const entry = deps.manifest.commands.find(
		(command) => command.command === item?.command
	);
	if (item === undefined || entry === undefined)
		return { label, ok: false, message: NO_COMMAND_MESSAGE };
	const reply = await ResultAsync.fromPromise(
		deps.call(entry, { ...item.args, [APPROVAL_ID_ARG]: id }),
		callFailure
	);
	return reply.match(
		() => ({ label, ok: true, message: DONE_MESSAGE }),
		(error) => ({ label, ok: false, message: error.message })
	);
}

/**
 * Runs the approved calls in order. A call the server settled already is shown, not run again.
 * Each outcome goes to the machine as an itemDone event.
 */
async function runCalls(
	start: Running,
	deps: ApprovalDeps,
	runner: ItemRunner
): Promise<ApprovalState> {
	let current: ApprovalState = start;
	await runner(start.labels, async (index) => {
		const settled = start.outcomes[index];
		if (settled !== undefined) return settled;
		const outcome = await callItem(
			deps,
			start.id,
			start.items[index],
			start.labels[index] ?? ""
		);
		current = transition(current, { type: "itemDone", index, outcome });
		return outcome;
	});
	return current;
}

/** Output of one run. In a TTY the progress lines go live; otherwise they are part of the outcome. */
type Output = {
	stdout: string[];
	stderr: string[];
	progress: (line: string) => void;
};

function outputFor(deps: ApprovalDeps): Output {
	const stdout: string[] = [];
	const stderr: string[] = [];
	return {
		stdout,
		stderr,
		progress: (line) => {
			if (deps.tty) deps.live(line);
			else stdout.push(line);
		},
	};
}

/** A failure ends the run. `argv` is the call as typed, so a retry of a network failure echoes it. */
function failureOutcome(
	error: CliError,
	output: Output,
	argv: readonly string[] = []
): Outcome {
	const target = argv.length > 0 ? { argv } : undefined;
	output.stderr.push(
		printable(error.message),
		nextLine(failureNext(error, target))
	);
	return {
		exitCode: error.exitCode,
		stdout: output.stdout,
		stderr: output.stderr,
	};
}

/** An expired approval: nothing ran, or the calls that did run are listed and the approval is shown. */
function expiredOutcome(state: Expired, output: Output): Outcome {
	const ran = state.items.filter((item) => item.status !== "open").length;
	if (ran === 0) {
		output.stderr.push(EXPIRED_LINE, ...rerunLines(state.argv));
		return {
			exitCode: EXIT_FAILED,
			stdout: output.stdout,
			stderr: output.stderr,
		};
	}
	output.stdout.push(
		...doneOutcomes(state.items).map((outcome) => outcomeLine(outcome))
	);
	output.stderr.push(
		`Approval expired after ${ran} of ${state.items.length} calls ran.`,
		nextLine([showCommand(state.id)])
	);
	return {
		exitCode: EXIT_FAILED,
		stdout: output.stdout,
		stderr: output.stderr,
	};
}

/** The last lines of a run: the summary or the reason it stopped, and the exit code. */
function finalize(
	state: ApprovalState,
	output: Output,
	failureArgv: readonly string[]
): Outcome {
	switch (state.kind) {
		case "finished": {
			const ok = state.outcomes.filter((outcome) => outcome.ok).length;
			const failed = state.outcomes.length - ok;
			output.stdout.push(
				`${ok} ok${SUMMARY_SEPARATOR}${failed} failed`,
				nextLine([showCommand(state.id)])
			);
			return {
				exitCode: failed === 0 ? EXIT_OK : EXIT_FAILED,
				stdout: output.stdout,
				stderr: output.stderr,
			};
		}
		case "denied":
			output.stderr.push(DENIED_LINE, nextLine([showCommand(state.id)]));
			return {
				exitCode: EXIT_FAILED,
				stdout: output.stdout,
				stderr: output.stderr,
			};
		case "expired":
			return expiredOutcome(state, output);
		case "failed":
			return failureOutcome(state.error, output, failureArgv);
		default:
			return failureOutcome(
				failure(
					`${STOPPED_EARLY} Run ${rerunLine(failureArgv)} again.`
				),
				output
			);
	}
}

function requestJson(id: string, url: string, expiresAtMs: number): string {
	const document = {
		approval: {
			id,
			state: "pending",
			url,
			expiresAt: zurichIso(new Date(expiresAtMs)),
		},
		next: [waitCommand(id)],
	};
	return JSON.stringify(document, null, JSON_INDENT);
}

/** The block a person reads before anything runs. */
function requestBlock(
	title: string,
	url: string,
	expiresAtMs: number
): string[] {
	return [
		BLOCK_HEADING,
		printable(title),
		url,
		`valid until ${zurichTime(new Date(expiresAtMs))}`,
	];
}

function runnerFor(deps: ApprovalDeps, output: Output): ItemRunner {
	if (deps.runItems !== undefined) return deps.runItems;
	return deps.tty ? listrRunner : plainRunner(output.progress);
}

/**
 * Waits for the decision, then runs the approved calls, then finishes with the summary.
 * `failureArgv` is the call a failure's retry echoes: the held command, or the wait itself.
 */
async function settle(
	start: Waiting,
	deps: ApprovalDeps,
	output: Output,
	failureArgv: readonly string[]
): Promise<Outcome> {
	const decided = await waitForDecision(start, deps);
	if (decided.kind === "running")
		return finalize(
			await runCalls(decided, deps, runnerFor(deps, output)),
			output,
			failureArgv
		);
	// Decided on the server with no call left to run: its calls are shown as they stand.
	if (decided.kind === "finished")
		for (const outcome of decided.outcomes)
			output.progress(outcomeLine(outcome));
	return finalize(decided, output, failureArgv);
}

/** Asks for approval of the calls. Shows the block; in a TTY waits and runs them, otherwise exits 3. */
export async function runHeld(
	deps: ApprovalDeps,
	request: HeldRequest
): Promise<Outcome> {
	const output = outputFor(deps);
	const requested = await requestApproval(deps, request.items);
	if (requested.isErr())
		return finalize(
			{ kind: "failed", error: requested.error },
			output,
			request.argv
		);
	const { id, url, expiresAtMs } = requested.value;
	const saved = saveRecord(deps.home, {
		id,
		url,
		expiresAtMs,
		argv: [...request.argv],
		items: [...request.items],
	});
	if (saved.isErr())
		return finalize(
			{ kind: "failed", error: saved.error },
			output,
			request.argv
		);
	if (!deps.tty || deps.json) {
		if (deps.json) output.stdout.push(requestJson(id, url, expiresAtMs));
		else
			output.stdout.push(
				...requestBlock(request.title, url, expiresAtMs),
				nextLine([waitCommand(id)])
			);
		return {
			exitCode: EXIT_APPROVAL_NEEDED,
			stdout: output.stdout,
			stderr: output.stderr,
		};
	}
	for (const line of requestBlock(request.title, url, expiresAtMs))
		deps.live(line);
	deps.live(`${ID_LINE_PREFIX}${id}`);
	deps.live(nextLine([waitCommand(id)]));
	deps.live(WAITING_LINE);
	const start: Waiting = {
		kind: "waiting",
		id,
		url,
		expiresAtMs,
		items: request.items,
		argv: request.argv,
	};
	return settle(start, deps, output, approvalArgv(WAIT_VERB, id));
}

/** `approval wait <id>`: waits for the decision on a stored approval, then runs the approved calls. */
export async function runWait(
	deps: ApprovalDeps,
	id: string
): Promise<Outcome> {
	const output = outputFor(deps);
	const argv = approvalArgv(WAIT_VERB, id);
	const record = await loadRecord(deps.home, id);
	if (record.isErr())
		return finalize({ kind: "failed", error: record.error }, output, argv);
	const { url, expiresAtMs, items, argv: heldArgv } = record.value;
	return settle(
		{ kind: "waiting", id, url, expiresAtMs, items, argv: heldArgv },
		deps,
		output,
		argv
	);
}

/** `approval show <id>`: the state and each call's status. Does not wait. */
export async function runShow(
	deps: ApprovalDeps,
	id: string
): Promise<Outcome> {
	const output = outputFor(deps);
	const argv = approvalArgv(SHOW_VERB, id);
	if (!isApprovalId(id))
		return failureOutcome(usageError(BAD_ID_MESSAGE), output);
	const status = await fetchStatus(deps, id);
	if (status.isErr()) return failureOutcome(status.error, output, argv);
	if (status.value === null)
		return failureOutcome(failure(LOST_MESSAGE), output, argv);
	const { state, items } = status.value;
	const next = state === "pending" ? waitCommand(id) : showCommand(id);
	if (deps.json) {
		const document = {
			approval: {
				id,
				state,
				items: items.map((item) => ({
					label: item.label,
					status: item.status,
				})),
			},
			next: [next],
		};
		output.stdout.push(JSON.stringify(document, null, JSON_INDENT));
	} else {
		output.stdout.push(
			`state: ${state}`,
			...items.map(
				(item) => `  ${printable(item.label)}: ${item.status}`
			),
			nextLine([next])
		);
	}
	return { exitCode: EXIT_OK, stdout: output.stdout, stderr: output.stderr };
}

/** The verb of an approval call (`wait` or `show`), or undefined when the call is not one. */
export function approvalVerb(
	positionals: readonly string[]
): string | undefined {
	if (positionals[0] !== APPROVAL_COMMAND) return undefined;
	return positionals[1] === WAIT_VERB || positionals[1] === SHOW_VERB
		? positionals[1]
		: undefined;
}

/** A call with no id after its verb. */
export function missingIdOutcome(verb: string): Outcome {
	const error = usageError(
		`${CLI_NAME} ${APPROVAL_COMMAND} ${verb} ${MISSING_ID_MESSAGE}`
	);
	return {
		exitCode: error.exitCode,
		stdout: [],
		stderr: [error.message, nextLine(failureNext(error))],
	};
}

/** A command is held when its approval applies to these args (see approvalWhenArgs). */
// dry-ignore -- the CLI never imports apps/web (manifest.ts), so this mirrors approvalApplies in cliSpec for the CLI's own CliCommand type
export function isHeld(
	entry: CliCommand,
	args: Record<string, unknown>
): boolean {
	if (!needsApproval(entry)) return false;
	const when = entry.approvalWhenArgs;
	return when === undefined || when.some((name) => args[name] !== undefined);
}
