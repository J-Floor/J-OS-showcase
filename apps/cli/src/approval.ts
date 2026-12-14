// Held commands: ask a board member, wait for the decision, then run the approved calls.
// approvalMachine.ts decides what happens next. approvalReply.ts reads the server's answers,
// approvalRender.ts prints the request and how a run ends, and this file makes the calls, keeps
// the record, and feeds the results back in as events.
import type { ConvexHttpClient } from "convex/browser";

import {
	type ApprovalEvent,
	type ApprovalState,
	DONE_MESSAGE,
	type HeldItem,
	type ItemOutcome,
	type Running,
	type ServerItem,
	transition,
	type Waiting,
} from "./approvalMachine.ts";
import { type ItemRunner, listrRunner, outcomeLine, plainRunner } from "./approvalProgress.ts";
import {
	type HeldRequest,
	failureOutcome,
	finalize,
	type Output,
	requestBlock,
	requestOutcome,
	rerunLine,
	waitCommand,
} from "./approvalRender.ts";
import { failure, fetchStatus, requestApproval } from "./approvalReply.ts";
import { isApprovalId, loadRecord, removeRecord, saveRecord } from "./approvalRecord.ts";
import { CliError, usageError } from "./cliError.ts";
import type { Deployment } from "./config.ts";
import { EXIT_APPROVAL_NEEDED, EXIT_FAILED, EXIT_OK } from "./exitCodes.ts";
import { failureNext } from "./failure.ts";
import { type CarriedFlags, nextLine } from "./help.ts";
import { type CliCommand, type CliManifest, needsApproval, nextOf } from "./manifest.ts";
import { APPROVAL_VERB, CLI_NAME, ROOT_HELP, SHOW_VERB, WAIT_VERB } from "./names.ts";
import { errorJson, fenced, jsonOutcome, type Outcome, type OutputMode } from "./output.ts";
import { printable } from "./present.ts";
import { touchedText, touchingCall } from "./touched.ts";

const POLL_INTERVAL_MS = 2_000;
const APPROVAL_ID_ARG = "approvalId";
const WAITING_LINE =
	"Waiting for a board member to approve in the browser. Ctrl-C stops waiting.";
const ID_LINE_PREFIX = "approval id: ";
const LOST_MESSAGE = "J-OS does not know this approval for this login.";
const NO_COMMAND_MESSAGE = "This CLI no longer has this command.";
const BAD_ID_MESSAGE = "That is not an approval id.";
const MISSING_ID_MESSAGE =
	"needs the approval id that the held command printed.";
/** What an item's server status reads as to a person: `open` never ran, `used` ran. */
const STATUS_WORDS: Record<ServerItem["status"], string> = {
	open: "not run",
	used: "ran",
};

/** The app's inputs for one run. The router supplies the real ones; tests supply fakes. */
export type ApprovalDeps = {
	client: ConvexHttpClient;
	manifest: CliManifest;
	home: string;
	/** The deployment the approvals belong to: their stored calls are kept per deployment. */
	deployment: Deployment;
	/** The flags every `next:` line of this run carries. */
	carried: CarriedFlags;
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

/** The words of `jfloor approval <verb> <id>`, as a failure retry echoes them. */
function approvalArgv(verb: string, id: string): string[] {
	return [APPROVAL_VERB, verb, id];
}

/** Where a finished approval points: the held command's own follow-ups, never the finished approval. */
function afterItems(deps: ApprovalDeps, items: readonly HeldItem[]): string[] {
	const entry = deps.manifest.commands.find((command) => command.command === items[0]?.command);
	return entry === undefined ? [ROOT_HELP] : nextOf(entry, deps.manifest.commands);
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
	const status = await fetchStatus(deps.client, id);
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

/** Runs one approved call. Its message names the record it touched, or says done when it names none. */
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
	const { reply, touched } = await touchingCall({
		client: deps.client,
		manifest: deps.manifest,
		entry,
		args: item.args,
		run: () => deps.call(entry, { ...item.args, [APPROVAL_ID_ARG]: id }),
	});
	if (reply.isErr()) return { label, ok: false, message: reply.error.message };
	return touched === undefined
		? { label, ok: true, message: DONE_MESSAGE }
		: { label, ok: true, message: touchedText(touched), touched };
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

function outputFor(deps: ApprovalDeps): Output {
	const stdout: string[] = [];
	const stderr: string[] = [];
	const records: string[] = [];
	return {
		stdout,
		stderr,
		records,
		progress: (line) => {
			if (deps.tty) deps.live(line);
			else records.push(line);
		},
		carried: deps.carried,
		json: deps.json,
	};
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
	const after = afterItems(deps, start.items);
	// One line when the wait starts, in a TTY and without one: a reader of a file sees the wait is on.
	if (!deps.json) deps.live(WAITING_LINE);
	const decided = await waitForDecision(start, deps);
	if (decided.kind === "running") {
		const ran = await runCalls(decided, deps, runnerFor(deps, output));
		if (ran.kind === "finished") retireWhenSettled(deps, start.id, ran.outcomes);
		return finalize(ran, output, { id: start.id, argv: failureArgv, after });
	}
	// Decided on the server with no call left to run: its calls are shown as they stand.
	if (decided.kind === "finished") {
		for (const outcome of decided.outcomes)
			output.progress(outcomeLine(outcome));
		retireWhenSettled(deps, start.id, decided.outcomes);
	}
	// Denied or expired: nothing more can run, so the record goes. A failed call keeps it, so a rerun can run it.
	if (decided.kind === "denied" || decided.kind === "expired")
		retire(deps, start.id);
	return finalize(decided, output, { id: start.id, argv: failureArgv, after });
}

/** Drops a finished approval's stored calls once every call ran ok. A call that failed keeps the record: its server item stays open, so a rerun of the wait runs it again. */
function retireWhenSettled(deps: ApprovalDeps, id: string, outcomes: readonly ItemOutcome[]): void {
	if (outcomes.every((outcome) => outcome.ok)) retire(deps, id);
}

/** Drops a decided approval's stored calls: a rerun of its wait has nothing left to do. */
function retire(deps: ApprovalDeps, id: string): void {
	removeRecord(deps.home, deps.deployment, id);
}

/** Asks for approval of the calls. Shows the block; in a TTY waits and runs them, otherwise exits 3. */
export async function runHeld(
	deps: ApprovalDeps,
	request: HeldRequest
): Promise<Outcome> {
	const output = outputFor(deps);
	const requested = await requestApproval(deps.client, request.items);
	if (requested.isErr())
		return finalize({ kind: "failed", error: requested.error }, output, { id: "", argv: request.argv, after: [] });
	const found = requested.value;
	const { id, url, expiresAtMs } = found;
	const saved = saveRecord(deps.home, deps.deployment, {
		id,
		url,
		expiresAtMs,
		argv: [...request.argv],
		items: [...request.items],
	});
	if (saved.isErr())
		return finalize({ kind: "failed", error: saved.error }, output, { id, argv: request.argv, after: [] });
	if (!deps.tty || deps.json) {
		if (deps.json) return requestOutcome(found, output.carried, deps.manifest.siteTimeZone);
		output.stdout.push(
			...requestBlock(request, found, deps.manifest.siteTimeZone),
			nextLine([waitCommand(id)], output.carried)
		);
		return {
			exitCode: EXIT_APPROVAL_NEEDED,
			stdout: output.stdout,
			stderr: output.stderr,
		};
	}
	for (const line of requestBlock(request, found, deps.manifest.siteTimeZone)) deps.live(line);
	deps.live(`${ID_LINE_PREFIX}${id}`);
	deps.live(nextLine([waitCommand(id)], output.carried));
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
	const record = await loadRecord(deps.home, deps.deployment, id);
	if (record.isErr())
		return finalize({ kind: "failed", error: record.error }, output, { id, argv, after: [] });
	const { url, expiresAtMs, items, argv: heldArgv } = record.value;
	return settle(
		{ kind: "waiting", id, url, expiresAtMs, items, argv: heldArgv },
		deps,
		output,
		argv
	);
}

/** Where `approval show` points for a decided approval: the held command's follow-ups, when its record is still stored. */
async function afterOfShow(deps: ApprovalDeps, id: string): Promise<string[]> {
	const record = await loadRecord(deps.home, deps.deployment, id);
	return record.isErr() ? [ROOT_HELP] : afterItems(deps, record.value.items);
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
	const status = await fetchStatus(deps.client, id);
	if (status.isErr()) return failureOutcome(status.error, output, argv);
	if (status.value === null)
		return failureOutcome(failure(LOST_MESSAGE), output, argv);
	const { state, items } = status.value;
	// A pending or approved approval is still waited on; a decided one points at the held command's follow-ups.
	const next = state === "pending" || state === "approved" ? [waitCommand(id)] : await afterOfShow(deps, id);
	if (deps.json)
		return jsonOutcome(
			EXIT_OK,
			{
				ok: true,
				approval: { id, state },
				untrusted: { items: items.map((item) => ({ label: item.label, status: STATUS_WORDS[item.status] })) },
				next,
			},
			output.carried
		);
	output.stdout.push(
		`state: ${state}`,
		...fenced(items.map((item) => `  ${printable(item.label)}: ${STATUS_WORDS[item.status]}`)),
		nextLine(next, output.carried)
	);
	return { exitCode: EXIT_OK, stdout: output.stdout, stderr: output.stderr };
}

/** The verb of an approval call (`wait` or `show`), or undefined when the call is not one. */
export function approvalVerb(
	positionals: readonly string[]
): string | undefined {
	if (positionals[0] !== APPROVAL_VERB) return undefined;
	return positionals[1] === WAIT_VERB || positionals[1] === SHOW_VERB
		? positionals[1]
		: undefined;
}

/** A call with no id after its verb. */
export function missingIdOutcome(verb: string, mode: OutputMode): Outcome {
	const error = usageError(
		`${CLI_NAME} ${APPROVAL_VERB} ${verb} ${MISSING_ID_MESSAGE}`
	);
	if (mode.json) return jsonOutcome(error.exitCode, { ok: false, error: errorJson(error), untrusted: {}, next: failureNext(error) }, mode);
	return {
		exitCode: error.exitCode,
		stdout: [],
		stderr: [error.message, nextLine(failureNext(error), mode)],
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
