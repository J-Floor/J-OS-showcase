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
const EXPIRED_MESSAGE =
	"This login expired before it was approved. Run jfloor login again.";
const UNKNOWN_MESSAGE =
	"J-OS does not know this login. Run jfloor login again.";

export const INITIAL_LOGIN_STATE: LoginState = { kind: "starting" };

function stop(reason: StopReason, error: CliError): LoginState {
	return { kind: "stopped", reason, error };
}

function expiredStop(): LoginState {
	return stop("expired", new CliError(EXPIRED_MESSAGE, EXIT_NOT_SIGNED_IN));
}

function fromStarting(event: LoginEvent): LoginState {
	if (event.type === "started") {
		return {
			kind: "waiting",
			pollSecret: event.started.pollSecret,
			expiresAtMs: event.started.expiresAt.getTime(),
		};
	}
	if (event.type === "startFailed") return stop("failed", event.error);
	return INITIAL_LOGIN_STATE;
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

function fromWaiting(state: Waiting, event: LoginEvent): LoginState {
	if (event.type === "tick") {
		return event.nowMs >= state.expiresAtMs ? expiredStop() : state;
	}
	if (event.type === "polled") {
		return fromPoll(event.poll) ?? state;
	}
	if (event.type === "pollFailed") return stop("failed", event.error);
	return state;
}

function fromSaving(state: Saving, event: LoginEvent): LoginState {
	if (event.type === "saved")
		return {
			kind: "signedIn",
			name: state.name,
			tier: state.tier,
			expiresAtMs: state.expiresAtMs,
		};
	if (event.type === "saveFailed") return stop("failed", event.error);
	return state;
}

// Pure: state and event in, next state out. The I/O wrapper in login.ts
// performs the requests and the save, then feeds the results back in as events.
export function transition(state: LoginState, event: LoginEvent): LoginState {
	switch (state.kind) {
		case "starting":
			return fromStarting(event);
		case "waiting":
			return fromWaiting(state, event);
		case "saving":
			return fromSaving(state, event);
		case "signedIn":
		case "stopped":
			return state;
	}
}
