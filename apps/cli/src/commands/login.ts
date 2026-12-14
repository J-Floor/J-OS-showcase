import { err, ok, Result, ResultAsync } from "neverthrow";

import { CliError, networkError } from "../cliError.ts";
import type { Deployment } from "../config.ts";
import { EXIT_FAILED, EXIT_OK } from "../exitCodes.ts";
import { isRecord } from "../guards.ts";
import { type CarriedFlags, nextLine } from "../help.ts";
import { ROOT_HELP, SIGN_IN_COMMAND, SIGN_OUT_COMMAND } from "../names.ts";
import { fenced } from "../output.ts";
import { printable, SUCCESS_MARK } from "../present.ts";
import {
	HTTP_FORBIDDEN,
	HTTP_GONE,
	HTTP_NOT_FOUND,
	HTTP_OK,
	HTTP_SERVER_ERROR_MAX,
	HTTP_SERVER_ERROR_MIN,
	HTTP_SERVICE_UNAVAILABLE,
	HTTP_TOO_MANY_REQUESTS,
	HTTP_UNAUTHORIZED,
} from "../httpStatus.ts";
import { zoneDateTime, zoneTime } from "../time.ts";
import { load, save, type TokenStoreDeps } from "../tokenStore.ts";
import { bearerGet } from "../session.ts";

import {
	INITIAL_LOGIN_STATE,
	type LoginEvent,
	type LoginState,
	type Poll,
	type Saving,
	type Started,
	transition,
	type Waiting,
} from "./loginMachine.ts";

const POLL_INTERVAL_MS = 5_000;
/** The command waits for the approval and prints the sign-in when it lands: an agent runs it in the background. */
const KEEP_RUNNING_LINE =
	"Keep this command running until it prints Signed in. Stopping it ends the wait; the link then expires unused.";
const HEADING = "◆ A board member approves this login in J floor";
const WAITING_SUFFIX = " · waiting…";
const SESSION_PATH = "/api/auth/get-session";

// Poll replies that carry no data beyond their status.
const POLL_BY_STATUS: Record<number, Poll> = {
	[HTTP_FORBIDDEN]: { status: "denied" },
	[HTTP_GONE]: { status: "expired" },
	[HTTP_NOT_FOUND]: { status: "unknown" },
	[HTTP_TOO_MANY_REQUESTS]: { status: "rate-limited" },
};

type LoginInput = {
	target: Deployment;
	carried: CarriedFlags;
	siteUrl: string;
	/** The site's zone, from the command list: the times login prints read in it. */
	siteTimeZone: string;
	hostname: string;
	fetch: typeof fetch;
	store: TokenStoreDeps;
	sleep: (ms: number) => Promise<void>;
	now: () => number;
	print: (line: string) => void;
	printError: (line: string) => void;
};

async function readJson(response: Response): Promise<Record<string, unknown>> {
	const body: unknown = await response.json().catch(() => null);
	return isRecord(body) ? body : {};
}

/** The name a session's user goes by, from better-auth's get-session body. Undefined when the body has no user. */
export function signedInNameOf(body: unknown): string | undefined {
	if (!isRecord(body) || !isRecord(body.user)) return undefined;
	const { name, email } = body.user;
	if (typeof name === "string" && name.trim() !== "") return name;
	return typeof email === "string" && email !== "" ? email : undefined;
}

/**
 * Who this machine is signed in as on the deployment, from the stored token. Null when nothing is
 * stored or the server no longer knows the session: a stale token must not block a new sign-in.
 */
async function storedSignIn(
	input: LoginInput
): Promise<Result<string | null, CliError>> {
	const stored = await load(input.target, input.store);
	if (stored === null) return ok(null);
	const sent = await bearerGet(`${input.siteUrl}${SESSION_PATH}`, stored, input.fetch);
	if (sent.isErr()) return err(sent.error);
	const response = sent.value;
	if (
		response.status === HTTP_UNAUTHORIZED ||
		response.status === HTTP_FORBIDDEN
	)
		return ok(null);
	if (!response.ok)
		return err(
			new CliError(
				`J-OS refused the sign-in check (HTTP ${response.status}). Retry in a moment.`,
				EXIT_FAILED
			)
		);
	return ok(signedInNameOf(await readJson(response)) ?? null);
}

/** The refusal to sign in twice: the status line, the stored name in its fence, then the logout that ends it. */
function alreadySignedInLines(input: LoginInput, name: string): string[] {
	return [
		`Already signed in to ${input.target} on this machine.`,
		...fenced([printable(name)]),
		nextLine([SIGN_OUT_COMMAND], input.carried),
	];
}

function unexpectedReply(status: number): CliError {
	return new CliError(`Unexpected reply from J-OS (HTTP ${status}).`, EXIT_FAILED);
}

async function startLogin(
	input: LoginInput
): Promise<Result<Started, CliError>> {
	const sent = await ResultAsync.fromPromise(
		input.fetch(`${input.siteUrl}/cli/login/start`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ hostname: input.hostname }),
		}),
		(cause) => networkError(cause)
	);
	if (sent.isErr()) return err(sent.error);
	const response = sent.value;
	if (response.status === HTTP_TOO_MANY_REQUESTS) {
		return err(
			new CliError(
				"Too many login attempts. Wait a few minutes, then retry.",
				EXIT_FAILED
			)
		);
	}
	if (response.status === HTTP_SERVICE_UNAVAILABLE) {
		return err(
			new CliError("J-OS is busy. Retry in a moment.", EXIT_FAILED)
		);
	}
	const body = await readJson(response);
	const rawExpiry = body.expiresAt;
	const expiresAt = new Date(
		typeof rawExpiry === "string" || typeof rawExpiry === "number"
			? rawExpiry
			: Number.NaN
	);
	const { pollSecret, url } = body;
	const isValid =
		response.ok &&
		typeof pollSecret === "string" &&
		typeof url === "string" &&
		!Number.isNaN(expiresAt.getTime());
	if (!isValid) return err(unexpectedReply(response.status));
	return ok({ pollSecret, url, expiresAt });
}

function isServerError(status: number): boolean {
	return status >= HTTP_SERVER_ERROR_MIN && status <= HTTP_SERVER_ERROR_MAX;
}

function parseOkBody(body: Record<string, unknown>): Result<Poll, CliError> {
	if (body.status === "pending") return ok({ status: "pending" });
	if (
		body.status === "paired" &&
		typeof body.sessionToken === "string" &&
		isRecord(body.person) &&
		typeof body.person.name === "string" &&
		typeof body.person.tier === "string" &&
		typeof body.expiresAt === "number"
	) {
		return ok({
			status: "paired",
			sessionToken: body.sessionToken,
			name: body.person.name,
			tier: body.person.tier,
			expiresAtMs: body.expiresAt,
		});
	}
	return err(unexpectedReply(HTTP_OK));
}

// 5xx and network failures are transient: the poll keeps waiting until the deadline.
export function parsePoll(
	status: number,
	body: Record<string, unknown>
): Result<Poll, CliError> {
	if (status === HTTP_OK) return parseOkBody(body);
	const mapped = POLL_BY_STATUS[status];
	if (mapped !== undefined) return ok(mapped);
	if (isServerError(status)) return ok({ status: "unavailable" });
	return err(unexpectedReply(status));
}

async function pollOnce(
	input: LoginInput,
	pollSecret: string
): Promise<Result<Poll, CliError>> {
	const sent = await ResultAsync.fromPromise(
		input.fetch(`${input.siteUrl}/cli/login/poll`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ pollSecret }),
		}),
		(cause) => cause
	);
	if (sent.isErr()) return ok({ status: "unavailable" });
	return parsePoll(sent.value.status, await readJson(sent.value));
}

function printStartBlock(input: LoginInput, started: Started): void {
	input.print(HEADING);
	input.print(`  ${started.url}`);
	input.print(
		`  valid until ${zoneTime(started.expiresAt, input.siteTimeZone)}${WAITING_SUFFIX}`
	);
	input.print(KEEP_RUNNING_LINE);
}

function fallbackNotice(reason: string, path: string): string {
	return `Keychain unavailable (${reason}); token saved to ${path} (readable only by you).`;
}

// One waiting step: sleep, check the deadline, then poll once if still waiting.
async function waitAndPoll(
	input: LoginInput,
	state: Waiting
): Promise<LoginState> {
	await input.sleep(POLL_INTERVAL_MS);
	const ticked = transition(state, { type: "tick", nowMs: input.now() });
	if (ticked.kind !== "waiting") return ticked;
	const poll = await pollOnce(input, state.pollSecret);
	const event: LoginEvent = poll.isOk()
		? { type: "polled", poll: poll.value }
		: { type: "pollFailed", error: poll.error };
	return transition(ticked, event);
}

async function saveSession(
	state: Saving,
	target: Deployment,
	store: TokenStoreDeps
): Promise<LoginState> {
	const saved = await save(target, state.sessionToken, store);
	const event: LoginEvent = saved.isOk()
		? { type: "saved" }
		: { type: "saveFailed", error: saved.error };
	return transition(state, event);
}

/** The exit code to stop with when this machine may not start a sign-in, or undefined to go on. */
async function refusedBeforeStart(input: LoginInput): Promise<number | undefined> {
	// One sign-in per machine and deployment: a second login would leave the first session live.
	const current = await storedSignIn(input);
	if (current.isErr()) {
		input.printError(current.error.message);
		input.printError(nextLine([SIGN_IN_COMMAND], input.carried));
		return current.error.exitCode;
	}
	if (current.value === null) return undefined;
	for (const line of alreadySignedInLines(input, current.value))
		input.printError(line);
	return EXIT_FAILED;
}

// Drives the state machine: all sleeps, polls, and saves happen here.
export async function runLogin(input: LoginInput): Promise<number> {
	const refused = await refusedBeforeStart(input);
	if (refused !== undefined) return refused;
	const started = await startLogin(input);
	if (started.isOk()) printStartBlock(input, started.value);
	let state: LoginState = transition(
		INITIAL_LOGIN_STATE,
		started.isOk()
			? { type: "started", started: started.value }
			: { type: "startFailed", error: started.error }
	);
	const store: TokenStoreDeps = {
		...input.store,
		onFallback: (reason, path) => {
			input.printError(fallbackNotice(reason, path));
		},
	};
	while (state.kind === "waiting" || state.kind === "saving") {
		state =
			state.kind === "waiting"
				? await waitAndPoll(input, state)
				: await saveSession(state, input.target, store);
	}
	if (state.kind === "stopped") {
		input.printError(state.error.message);
		input.printError(nextLine([SIGN_IN_COMMAND], input.carried));
		return state.error.exitCode;
	}
	if (state.kind !== "signedIn") {
		// Unreachable: a successful start always moves the machine to waiting.
		return EXIT_FAILED;
	}
	input.print(`${SUCCESS_MARK} Signed in to ${input.target} as`);
	const nameLines = fenced([printable(`${state.name} (${state.tier})`)]);
	for (const line of nameLines) input.print(line);
	input.print(
		`  this machine ${input.hostname} · session ends ${zoneDateTime(new Date(state.expiresAtMs), input.siteTimeZone)}`
	);
	input.print(nextLine([ROOT_HELP], input.carried));
	return EXIT_OK;
}
