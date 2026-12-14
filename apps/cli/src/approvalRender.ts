// What a held command prints: the request the person reads before anything runs, and how a run
// ends (its summary, the reason it stopped, the exit code and the `next:` line). The values are
// server or typed values, so they are fenced; the CLI's own words stay outside the fence.
import { type ApprovalState, type HeldItem, doneOutcomes, type ItemOutcome } from "./approvalMachine.ts";
import { outcomeLine } from "./approvalProgress.ts";
import type { Requested, RequestedCall } from "./approvalReply.ts";
import { CliError } from "./cliError.ts";
import { EXIT_APPROVAL_NEEDED, EXIT_FAILED, EXIT_OK } from "./exitCodes.ts";
import { failureNext, typedLine } from "./failure.ts";
import { type CarriedFlags, nextLine } from "./help.ts";
import { APPROVAL_VERB, CLI_NAME, WAIT_VERB } from "./names.ts";
import { errorJson, fenced, jsonOutcome, type Outcome } from "./output.ts";
import { namedLineText, namedLinesJson, printable } from "./present.ts";
import { zoneIso, zoneTime } from "./time.ts";

const BLOCK_HEADING = "◆ Approval needed · nothing ran yet";
const BATCH_TITLE_CALLS = "calls";
const SINGLE_CALL = 1;
const INDENT = "  ";
const DENIED_LINE = "Denied by you. Nothing ran.";
const EXPIRED_LINE = "Approval expired. Nothing ran.";
const STDIN_FLAG = "--stdin";
const STDIN_RERUN_LINE = "Re-pipe the same input to the rerun.";
const ROOT_HELP_WORDS = ["--help"];
const STOPPED_EARLY = "The approval stopped before its calls finished.";
const SUMMARY_SEPARATOR = " · ";
const APPROVAL_REQUIRED_CODE = "CliApprovalRequired";
const APPROVAL_REQUIRED_MESSAGE = "This command needs approval.";
const CALLS_FAILED_CODE = "CallsFailed";

/** A held request: the calls, the command's own description, and the command words as typed. */
export type HeldRequest = {
	items: HeldItem[];
	describe: string;
	argv: readonly string[];
};

/** Output of one run. In a TTY the progress lines go live. Otherwise they are collected as
 *  `records` (server values) and fenced into stdout by `flushRecords`, before the CLI's own summary.
 *  In `--json` the records are not printed: the calls go under `untrusted`. */
export type Output = {
	stdout: string[];
	stderr: string[];
	records: string[];
	progress: (line: string) => void;
	carried: CarriedFlags;
	json: boolean;
};

/** An expired approval, as the machine's state names it. */
type Expired = Extract<ApprovalState, { kind: "expired" }>;

/** How a run ended: the exit code, the calls with their outcomes, the note and the `next:` items. */
type End = {
	exitCode: number;
	/** The error code a `--json` run names when it did not succeed. */
	code: string;
	calls: ItemOutcome[];
	message: string;
	notes: string[];
	next: string[];
};

/** Where a run ends: the approval's id, the call a failure's retry echoes, and where a decided approval points next. */
type Ending = { id: string; argv: readonly string[]; after: readonly string[] };

/** The command to run again as typed. Nothing stored (an empty argv) points at the root help. */
export function rerunLine(argv: readonly string[]): string {
	return typedLine(argv.length === 0 ? ROOT_HELP_WORDS : argv);
}

/** The command that waits for an approval, as typed. */
export function waitCommand(id: string): string {
	return `${CLI_NAME} ${APPROVAL_VERB} ${WAIT_VERB} ${id}`;
}

/** Moves the collected call lines into stdout, fenced: they are server values. */
function flushRecords(output: Output): void {
	output.stdout.push(...fenced(output.records));
	output.records.length = 0;
}

/** A failure ends the run. `argv` is the call as typed, so a retry of a network failure echoes it. */
export function failureOutcome(
	error: CliError,
	output: Output,
	argv: readonly string[] = []
): Outcome {
	const target = argv.length > 0 ? { argv } : undefined;
	const next = failureNext(error, target);
	if (output.json)
		return jsonOutcome(error.exitCode, { ok: false, error: errorJson(error), untrusted: {}, next }, output.carried);
	output.stderr.push(printable(error.message), nextLine(next, output.carried));
	return {
		exitCode: error.exitCode,
		stdout: output.stdout,
		stderr: output.stderr,
	};
}

/** The end of a run, from its state. `after` is where a decided approval points next. */
function endOf(
	state: ApprovalState,
	failureArgv: readonly string[],
	after: readonly string[]
): End {
	switch (state.kind) {
		case "finished": {
			const failed = state.outcomes.filter((outcome) => !outcome.ok).length;
			return {
				exitCode: failed === 0 ? EXIT_OK : EXIT_FAILED,
				code: CALLS_FAILED_CODE,
				calls: [...state.outcomes],
				message: failed === 0 ? "" : `${failed} of ${state.outcomes.length} calls failed.`,
				notes: [],
				next: [...after],
			};
		}
		case "denied":
			return { exitCode: EXIT_FAILED, code: "Denied", calls: [], message: DENIED_LINE, notes: [], next: [...after] };
		case "expired":
			return expiredEnd(state, after);
		case "failed":
			return {
				exitCode: state.error.exitCode,
				code: state.error.code,
				calls: [],
				message: state.error.message,
				notes: [],
				next: failureNext(state.error, failureArgv.length > 0 ? { argv: failureArgv } : undefined),
			};
		default:
			return {
				exitCode: EXIT_FAILED,
				code: "Stopped",
				calls: [],
				message: STOPPED_EARLY,
				notes: [],
				next: [rerunLine(failureArgv)],
			};
	}
}

/** An expired approval: nothing ran, so it reruns the command; calls that ran are listed, and the command's follow-ups come next. */
function expiredEnd(state: Expired, after: readonly string[]): End {
	const ran = state.items.filter((item) => item.status !== "open").length;
	if (ran === 0)
		return {
			exitCode: EXIT_FAILED,
			code: "Expired",
			calls: [],
			message: EXPIRED_LINE,
			notes: state.argv.includes(STDIN_FLAG) ? [STDIN_RERUN_LINE] : [],
			next: [rerunLine(state.argv)],
		};
	return {
		exitCode: EXIT_FAILED,
		code: "Expired",
		calls: doneOutcomes(state.items),
		message: `Approval expired after ${ran} of ${state.items.length} calls ran.`,
		notes: [],
		next: [...after],
	};
}

/** One call of a run, as the `--json` document names it: a touched record as data, otherwise its message. */
function callJson(call: ItemOutcome): Record<string, unknown> {
	const base = { label: call.label, ok: call.ok };
	return call.touched === undefined ? { ...base, message: call.message } : { ...base, touched: call.touched };
}

/** The `--json` document of a run's end: the calls under `untrusted`, the CLI's own status outside it. */
function jsonEnd(state: ApprovalState, end: End, id: string, carried: CarriedFlags): Outcome {
	const isSuccess = end.exitCode === EXIT_OK;
	return jsonOutcome(
		end.exitCode,
		{
			ok: isSuccess,
			...(isSuccess ? {} : { error: { code: end.code, message: end.message, retryable: false } }),
			...(id === "" ? {} : { approval: { id, state: state.kind } }),
			untrusted: { calls: end.calls.map(callJson) },
			next: end.next,
		},
		carried
	);
}

/**
 * The last lines of a run: the summary or the reason it stopped, and the exit code. `after` is
 * where a decided approval points next (the held command's follow-ups).
 */
export function finalize(state: ApprovalState, output: Output, ending: Ending): Outcome {
	const { id, argv: failureArgv, after } = ending;
	const end = endOf(state, failureArgv, after);
	if (output.json) return jsonEnd(state, end, id, output.carried);
	if (state.kind === "failed") return failureOutcome(state.error, output, failureArgv);
	if (state.kind === "expired" && end.calls.length > 0)
		output.records.push(...end.calls.map((call) => outcomeLine(call)));
	flushRecords(output);
	if (state.kind === "finished") {
		const ok = end.calls.filter((outcome) => outcome.ok).length;
		const failed = end.calls.length - ok;
		output.stdout.push(
			`${ok} ok${SUMMARY_SEPARATOR}${failed} failed`,
			nextLine(end.next, output.carried)
		);
		return { exitCode: end.exitCode, stdout: output.stdout, stderr: output.stderr };
	}
	if (state.kind === "running" || state.kind === "waiting" || state.kind === "requesting")
		return failureOutcome(new CliError(end.message, end.exitCode, { next: end.next }), output);
	output.stderr.push(end.message, ...end.notes, nextLine(end.next, output.carried));
	return { exitCode: end.exitCode, stdout: output.stdout, stderr: output.stderr };
}

/** A held request as `--json`: the approval to wait on, and the calls under `untrusted`. The run has not happened. */
export function requestOutcome(requested: Requested, carried: CarriedFlags, zone: string): Outcome {
	return jsonOutcome(
		EXIT_APPROVAL_NEEDED,
		{
			ok: false,
			error: { code: APPROVAL_REQUIRED_CODE, message: APPROVAL_REQUIRED_MESSAGE, retryable: false },
			approval: {
				id: requested.id,
				state: "pending",
				url: requested.url,
				expiresAt: zoneIso(new Date(requested.expiresAtMs), zone),
			},
			untrusted: {
				calls: requested.calls.map((call) => ({ label: call.label, effect: call.effect, arguments: namedLinesJson(call.lines) })),
			},
			next: [waitCommand(requested.id)],
		},
		carried
	);
}

/** What approving one call does, as a line under its heading, when the server names an effect. */
function effectLines(call: RequestedCall, indent: string): string[] {
	return call.effect === undefined ? [] : [`${indent}${call.effect}`];
}

/** The calls as the approval shows them: one call's effect and lines, or each call numbered with its own. Every value is shown in full. */
function callsLines(calls: readonly RequestedCall[]): string[] {
	const [only] = calls;
	if (calls.length === SINGLE_CALL && only !== undefined)
		return [...effectLines(only, ""), ...only.lines.map((line) => namedLineText(line))];
	return calls.flatMap((call, index) => [
		`call ${index + 1}`,
		...effectLines(call, INDENT),
		...call.lines.map((line) => `${INDENT}${namedLineText(line)}`),
	]);
}

/** The block a person reads before anything runs. The command's words and the values are server or typed values, so they are fenced. */
export function requestBlock(request: HeldRequest, requested: Requested, zone: string): string[] {
	const isSingle = request.items.length === SINGLE_CALL;
	return [
		BLOCK_HEADING,
		...(isSingle ? [] : [`${request.items.length} ${BATCH_TITLE_CALLS}`]),
		...fenced([printable(request.describe), ...callsLines(requested.calls)]),
		requested.url,
		`valid until ${zoneTime(new Date(requested.expiresAtMs), zone)}`,
	];
}
