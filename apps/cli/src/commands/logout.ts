// `jfloor logout`: ends this machine's CLI session on J-OS, then forgets the stored token and the
// stored approvals of that deployment. The server ends the session first. When the server says the
// session is already gone or not signed in, there is nothing left to end, so the local login is still
// cleared. When the server cannot be reached or fails, the token stays, so the sign-in is not lost
// while still live on the server.
import type { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { err, ok, Result, ResultAsync } from "neverthrow";

import { clearRecords } from "../approvalRecord.ts";
import { CliError } from "../cliError.ts";
import type { Deployment } from "../config.ts";
import { EXIT_NOT_SIGNED_IN, EXIT_OK } from "../exitCodes.ts";
import { type CarriedFlags, nextLine } from "../help.ts";
import { SIGN_IN_COMMAND, SIGN_OUT_COMMAND } from "../names.ts";
import { callFailure } from "../serverError.ts";
import { clear, load, type TokenStoreDeps } from "../tokenStore.ts";

/** The server function that ends the caller's own CLI session. */
const LOGOUT_FUNCTION = "cli/sessions:logout";
/** Refusals that mean the session is already ended or never was: the local login can go. */
const ALREADY_ENDED_CODES: readonly string[] = ["NotAuthenticated", "CliSessionNotFound"];

/** The flat approval files the old layout wrote, and how many this logout removed. */
function flatRemovedLine(count: number): string {
	return `Removed ${count} old approval ${count === 1 ? "file" : "files"} from the flat folder ~/.cache/jfloor/approvals/.`;
}

/** The status lines name the deployment and this machine, so a staging sign-out cannot pass for a prod one. */
function notSignedInLine(target: Deployment): string {
	return `Not signed in to ${target} on this machine.`;
}

function signedOutLine(target: Deployment, hostname: string): string {
	return `Signed out of ${target}. This machine ${hostname}: the session ended on J-OS and the stored login is gone.`;
}

function alreadyEndedLine(target: Deployment, hostname: string): string {
	return `Signed out of ${target}. This machine ${hostname}: J-OS had already ended this session, and the stored login is gone.`;
}

/** Whether the server ended the session now, or it had already ended. */
type Ended = "ended" | "already-ended";

type LogoutInput = {
	target: Deployment;
	carried: CarriedFlags;
	home: string;
	hostname: string;
	store: TokenStoreDeps;
	connect: (target: Deployment) => Promise<Result<ConvexHttpClient, CliError>>;
	print: (line: string) => void;
	printError: (line: string) => void;
};

/** Ends the session on the server. A session the server already ended, or never accepted, counts as ended. */
async function endServerSession(input: LogoutInput): Promise<Result<Ended, CliError>> {
	const connected = await input.connect(input.target);
	if (connected.isErr()) {
		// The server no longer accepts this token: there is no session left to end.
		if (connected.error.exitCode === EXIT_NOT_SIGNED_IN) return ok("already-ended");
		return err(connected.error);
	}
	const ended = await ResultAsync.fromPromise(
		connected.value.mutation(makeFunctionReference<"mutation">(LOGOUT_FUNCTION), {}),
		(cause) => callFailure(cause)
	);
	if (ended.isErr()) {
		if (ALREADY_ENDED_CODES.includes(ended.error.code)) return ok("already-ended");
		return err(ended.error);
	}
	return ok("ended");
}

/** Runs `jfloor logout`: the server first, then this machine's token and approvals. */
export async function runLogout(input: LogoutInput): Promise<number> {
	const { carried } = input;
	const loginNext = nextLine([SIGN_IN_COMMAND], carried);
	const stored = await load(input.target, input.store);
	if (stored === null) {
		const removed = clearRecords(input.home, input.target);
		input.print(notSignedInLine(input.target));
		if (removed > 0) input.print(flatRemovedLine(removed));
		input.print(loginNext);
		return EXIT_OK;
	}
	const ended = await endServerSession(input);
	if (ended.isErr()) {
		input.printError(ended.error.message);
		input.printError("This machine is still signed in.");
		input.printError(nextLine([SIGN_OUT_COMMAND], carried));
		return ended.error.exitCode;
	}
	await clear(input.target, input.store);
	const removed = clearRecords(input.home, input.target);
	input.print(ended.value === "ended" ? signedOutLine(input.target, input.hostname) : alreadyEndedLine(input.target, input.hostname));
	if (removed > 0) input.print(flatRemovedLine(removed));
	input.print(loginNext);
	return EXIT_OK;
}
