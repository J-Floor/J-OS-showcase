import { ConvexError } from "convex/values";

import { CliError, describe, networkError } from "./cliError.ts";
import {
	EXIT_APPROVAL_NEEDED,
	EXIT_FAILED,
	EXIT_NOT_SIGNED_IN,
} from "./exitCodes.ts";
import { isRecord } from "./guards.ts";
import { SIGN_IN_COMMAND } from "./names.ts";

const APPROVAL_NEEDED_MESSAGE = "This command needs approval.";
export const SIGN_IN_ENDED_MESSAGE = `Your sign-in has ended. Run ${SIGN_IN_COMMAND}.`;
const SERVER_FAILED_MESSAGE = "J-OS could not run this command.";
const ARGUMENT_ERROR = "ArgumentValidationError";
const UNKNOWN_CODE = "ServerRefused";
const SERVER_FAILED_CODE = "ServerFailed";
const ARGUMENT_INVALID_CODE = "ArgumentInvalid";
/** Errors a fetch raises when the request never got an answer: timeouts, refused or reset connections, lookups. */
const TRANSPORT_NAMES: readonly string[] = [
	"TypeError",
	"TimeoutError",
	"AbortError",
];
const TRANSPORT_CODES: readonly string[] = [
	"ECONNREFUSED",
	"ECONNRESET",
	"ENOTFOUND",
	"EAI_AGAIN",
	"ETIMEDOUT",
	"EHOSTUNREACH",
	"ENETUNREACH",
	"UND_ERR_CONNECT_TIMEOUT",
	"UND_ERR_SOCKET",
];

/** A server refusal carries `{ code, message }` in its ConvexError data. */
function refusal(data: unknown): CliError {
	const code =
		isRecord(data) && typeof data.code === "string"
			? data.code
			: UNKNOWN_CODE;
	const message =
		isRecord(data) && typeof data.message === "string"
			? data.message
			: code;
	if (code === "NotAuthenticated")
		return new CliError(SIGN_IN_ENDED_MESSAGE, EXIT_NOT_SIGNED_IN, {
			code,
		});
	if (code === "CliApprovalRequired")
		return new CliError(APPROVAL_NEEDED_MESSAGE, EXIT_APPROVAL_NEEDED, {
			code,
		});
	return new CliError(message, EXIT_FAILED, { code });
}

/** True when the call never got an answer: a transport failure, not a server error. */
function isTransportFailure(cause: unknown): boolean {
	if (!(cause instanceof Error)) return false;
	if (TRANSPORT_NAMES.includes(cause.name)) return true;
	const code = isRecord(cause) ? cause.code : undefined;
	if (typeof code === "string" && TRANSPORT_CODES.includes(code)) return true;
	const inner = isRecord(cause) ? cause.cause : undefined;
	return inner !== undefined && isTransportFailure(inner);
}

/** Maps a failed Convex call to a CLI error.
 *  A ConvexError maps by its code. A call the server rejects on its arguments is a
 *  failure with code ArgumentInvalid. A transport failure means J-OS could not be
 *  reached: exit 5, retryable. Any other error is the server failing: exit 1, not retryable. */
export function callFailure(cause: unknown): CliError {
	if (cause instanceof ConvexError) return refusal(cause.data);
	const text = describe(cause);
	if (text.includes(ARGUMENT_ERROR))
		return new CliError(text, EXIT_FAILED, { code: ARGUMENT_INVALID_CODE });
	if (isTransportFailure(cause)) return networkError(cause);
	return new CliError(SERVER_FAILED_MESSAGE, EXIT_FAILED, {
		code: SERVER_FAILED_CODE,
		retryable: false,
	});
}
