// The held-command flow as a state machine. Pure: state and event in, next state out.
// approval.ts performs the requests and the calls, then feeds the results back in as events.
// The server's state is the truth: the local deadline only stops polling.
import { machine } from "@j-os/machine";

import { CliError } from "./cliError.ts";
import { EXIT_FAILED } from "./exitCodes.ts";
import type { Touched } from "./touched.ts";

/** One call to run once approved: the command id and the args it takes (no approvalId). */
export type HeldItem = { command: string; args: Record<string, unknown> };

/** One call's outcome. `touched` is set when the call changed a record: `message` is that record's line. */
export type ItemOutcome = {
	label: string;
	ok: boolean;
	message: string;
	touched?: Touched;
};

export type ServerState =
	| "pending"
	| "approved"
	| "denied"
	| "expired"
	| "done";
export type ServerItem = { label: string; status: "open" | "used" };
export type ApprovalStatus = { state: ServerState; items: ServerItem[] };

export type ApprovalState =
	| {
			kind: "requesting";
			items: readonly HeldItem[];
			argv: readonly string[];
	  }
	| {
			kind: "waiting";
			id: string;
			url: string;
			expiresAtMs: number;
			items: readonly HeldItem[];
			argv: readonly string[];
	  }
	| {
			kind: "running";
			id: string;
			items: readonly HeldItem[];
			labels: readonly string[];
			/** Set for a call already settled on the server; undefined for a call still to run. */
			outcomes: readonly (ItemOutcome | undefined)[];
	  }
	| { kind: "finished"; id: string; outcomes: readonly ItemOutcome[] }
	| { kind: "denied"; id: string; argv: readonly string[] }
	| {
			kind: "expired";
			id: string;
			argv: readonly string[];
			items: readonly ServerItem[];
	  }
	| { kind: "failed"; error: CliError };

export type ApprovalEvent =
	| { type: "requested"; id: string; url: string; expiresAtMs: number }
	| { type: "requestFailed"; error: CliError }
	| { type: "polled"; status: ApprovalStatus; nowMs: number }
	| { type: "pollFailed"; error: CliError; nowMs: number }
	| { type: "lost"; error: CliError }
	| { type: "itemDone"; index: number; outcome: ItemOutcome };

type Requesting = Extract<ApprovalState, { kind: "requesting" }>;
export type Waiting = Extract<ApprovalState, { kind: "waiting" }>;
export type Running = Extract<ApprovalState, { kind: "running" }>;

export const DONE_MESSAGE = "done";
const NOT_RUN_MESSAGE = "not run";
const ALREADY_RAN_MESSAGE = "already ran";
const MISMATCH_MESSAGE =
	"J-OS and this CLI disagree on the calls. Nothing ran.";

function failed(error: CliError): ApprovalState {
	return { kind: "failed", error };
}

type Requested = Extract<ApprovalEvent, { type: "requested" }>;
type ItemDone = Extract<ApprovalEvent, { type: "itemDone" }>;

function requestedRule(state: Requesting, event: Requested): ApprovalState {
	return {
		kind: "waiting",
		id: event.id,
		url: event.url,
		expiresAtMs: event.expiresAtMs,
		items: state.items,
		argv: state.argv,
	};
}

function messageOf(status: ServerItem["status"]): string {
	switch (status) {
		case "used":
			return DONE_MESSAGE;
		case "open":
			return NOT_RUN_MESSAGE;
	}
}

/** Outcomes for an approval the server has decided: each call's own status. */
export function doneOutcomes(items: readonly ServerItem[]): ItemOutcome[] {
	return items.map((item) => ({
		label: item.label,
		ok: item.status === "used",
		message: messageOf(item.status),
	}));
}

/** A call the server already settled keeps its outcome; an open call is still to run. */
function settledOutcome(item: ServerItem): ItemOutcome | undefined {
	switch (item.status) {
		case "used":
			return {
				label: item.label,
				ok: true,
				message: ALREADY_RAN_MESSAGE,
			};
		case "open":
			return undefined;
	}
}

/** The run is finished once every call has an outcome; until then it keeps running. */
function runningOrFinished(
	id: string,
	items: readonly HeldItem[],
	labels: readonly string[],
	outcomes: readonly (ItemOutcome | undefined)[]
): ApprovalState {
	const settled = outcomes.filter(
		(outcome): outcome is ItemOutcome => outcome !== undefined
	);
	if (settled.length < outcomes.length)
		return { kind: "running", id, items, labels, outcomes };
	return { kind: "finished", id, outcomes: settled };
}

function startRunning(state: Waiting, status: ApprovalStatus): ApprovalState {
	if (status.items.length !== state.items.length)
		return failed(new CliError(MISMATCH_MESSAGE, EXIT_FAILED));
	return runningOrFinished(
		state.id,
		state.items,
		status.items.map((item) => item.label),
		status.items.map(settledOutcome)
	);
}

function fromPolled(
	state: Waiting,
	status: ApprovalStatus,
	nowMs: number
): ApprovalState {
	switch (status.state) {
		case "pending":
			// Still pending after the deadline: this is the last word, so the approval has expired.
			return nowMs >= state.expiresAtMs
				? {
						kind: "expired",
						id: state.id,
						argv: state.argv,
						items: status.items,
					}
				: state;
		case "denied":
			return { kind: "denied", id: state.id, argv: state.argv };
		case "expired":
			return {
				kind: "expired",
				id: state.id,
				argv: state.argv,
				items: status.items,
			};
		case "done":
			return {
				kind: "finished",
				id: state.id,
				outcomes: doneOutcomes(status.items),
			};
		case "approved":
			return startRunning(state, status);
	}
}

/** A failed poll is retried while the deadline is ahead. After it, or for any other error, the run fails. */
function fromPollFailed(
	state: Waiting,
	error: CliError,
	nowMs: number
): ApprovalState {
	return error.retryable && nowMs < state.expiresAtMs ? state : failed(error);
}

function fromRunning(state: Running, event: ItemDone): ApprovalState {
	const outcomes = state.outcomes.map((outcome, index) =>
		index === event.index ? event.outcome : outcome
	);
	return runningOrFinished(state.id, state.items, state.labels, outcomes);
}

// Pure: state and event in, next state out. Terminal states ignore every event.
const approvalMachine = machine<ApprovalState, ApprovalEvent>({
	name: "held command",
}).on({
	requesting: {
		requested: requestedRule,
		requestFailed: (_state, event) => failed(event.error),
		polled: "ignore",
		pollFailed: "ignore",
		lost: "ignore",
		itemDone: "ignore",
	},
	waiting: {
		requested: "ignore",
		requestFailed: "ignore",
		polled: (state, event) => fromPolled(state, event.status, event.nowMs),
		pollFailed: (state, event) =>
			fromPollFailed(state, event.error, event.nowMs),
		lost: (_state, event) => failed(event.error),
		itemDone: "ignore",
	},
	running: {
		requested: "ignore",
		requestFailed: "ignore",
		polled: "ignore",
		pollFailed: "ignore",
		lost: "ignore",
		itemDone: fromRunning,
	},
	finished: "ignore",
	denied: "ignore",
	expired: "ignore",
	failed: "ignore",
});

export const transition = approvalMachine.transition;
