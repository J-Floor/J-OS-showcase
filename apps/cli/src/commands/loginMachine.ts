import { machine } from "@j-os/machine";

import { CliError } from "../cliError.ts";
import { EXIT_FAILED, EXIT_NOT_SIGNED_IN } from "../exitCodes.ts";

export type Started = { pollSecret: string; expiresAt: Date; url: string };

export type Poll =
	| { status: "pending" }
	| {
			status: "paired";
			sessionToken: string;
			name: string;
			tier: string;
			expiresAtMs: number;
	  }
	| { status: "denied" }
	| { status: "expired" }
	| { status: "unknown" }
	| { status: "rate-limited" }
	| { status: "unavailable" };

type StopReason = "denied" | "expired" | "unknown" | "failed";

export type LoginState =
	| { kind: "starting" }
	| { kind: "waiting"; pollSecret: string; expiresAtMs: number }
	| {
			kind: "saving";
			sessionToken: string;
			name: string;
			tier: string;
			expiresAtMs: number;
	  }
	| { kind: "signedIn"; name: string; tier: string; expiresAtMs: number }
	| { kind: "stopped"; reason: StopReason; error: CliError };

export type LoginEvent =
	| { type: "started"; started: Started }
	| { type: "startFailed"; error: CliError }
	| { type: "tick"; nowMs: number }
	| { type: "polled"; poll: Poll }
	| { type: "pollFailed"; error: CliError }
	| { type: "saved" }
	| { type: "saveFailed"; error: CliError };

export type Waiting = Extract<LoginState, { kind: "waiting" }>;
export type Saving = Extract<LoginState, { kind: "saving" }>;

const DENIED_MESSAGE =
	"Login was denied in the browser. Nothing was signed in.";
const EXPIRED_MESSAGE = "This login expired before it was approved.";
const UNKNOWN_MESSAGE = "J-OS does not know this login.";

export const INITIAL_LOGIN_STATE: LoginState = { kind: "starting" };

function stop(reason: StopReason, error: CliError): LoginState {
	return { kind: "stopped", reason, error };
}

function expiredStop(): LoginState {
	return stop("expired", new CliError(EXPIRED_MESSAGE, EXIT_NOT_SIGNED_IN));
}

type Starting = Extract<LoginState, { kind: "starting" }>;
type StartedEvent = Extract<LoginEvent, { type: "started" }>;
type Tick = Extract<LoginEvent, { type: "tick" }>;

function startedRule(_state: Starting, event: StartedEvent): LoginState {
	return {
		kind: "waiting",
		pollSecret: event.started.pollSecret,
		expiresAtMs: event.started.expiresAt.getTime(),
	};
}

// undefined means the login keeps waiting.
function fromPoll(poll: Poll): LoginState | undefined {
	switch (poll.status) {
		case "pending":
		case "rate-limited":
		case "unavailable":
			return undefined;
		case "paired":
			return {
				kind: "saving",
				sessionToken: poll.sessionToken,
				name: poll.name,
				tier: poll.tier,
				expiresAtMs: poll.expiresAtMs,
			};
		case "denied":
			return stop("denied", new CliError(DENIED_MESSAGE, EXIT_FAILED));
		case "expired":
			return expiredStop();
		case "unknown":
			return stop("unknown", new CliError(UNKNOWN_MESSAGE, EXIT_FAILED));
	}
}

function fromTick(state: Waiting, event: Tick): LoginState {
	return event.nowMs >= state.expiresAtMs ? expiredStop() : state;
}

function signedInFrom(state: Saving): LoginState {
	return {
		kind: "signedIn",
		name: state.name,
		tier: state.tier,
		expiresAtMs: state.expiresAtMs,
	};
}

// Pure: state and event in, next state out. The I/O wrapper in login.ts
// performs the requests and the save, then feeds the results back in as events.
const loginMachine = machine<LoginState, LoginEvent>({ name: "login" }).on({
	starting: {
		started: startedRule,
		startFailed: (_state, event) => stop("failed", event.error),
		tick: "ignore",
		polled: "ignore",
		pollFailed: "ignore",
		saved: "ignore",
		saveFailed: "ignore",
	},
	waiting: {
		started: "ignore",
		startFailed: "ignore",
		tick: fromTick,
		polled: (state, event) => fromPoll(event.poll) ?? state,
		pollFailed: (_state, event) => stop("failed", event.error),
		saved: "ignore",
		saveFailed: "ignore",
	},
	saving: {
		started: "ignore",
		startFailed: "ignore",
		tick: "ignore",
		polled: "ignore",
		pollFailed: "ignore",
		saved: signedInFrom,
		saveFailed: (_state, event) => stop("failed", event.error),
	},
	signedIn: "ignore",
	stopped: "ignore",
});

export const transition = loginMachine.transition;
