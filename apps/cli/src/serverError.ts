import { ConvexError } from "convex/values";

import { CliError, describe, networkError } from "./cliError.ts";
import {
	EXIT_APPROVAL_NEEDED,
	EXIT_FAILED,
	EXIT_NOT_SIGNED_IN,
} from "./exitCodes.ts";
import { type ArgumentSpec, leafSpecsOf, memberFlagOf } from "./flags.ts";
import { exampleOf, placeholderOf } from "./flagKinds.ts";
import { isRecord } from "./guards.ts";

const APPROVAL_NEEDED_MESSAGE = "This command needs approval.";
export const SIGN_IN_ENDED_MESSAGE = "Your sign-in has ended.";
/** The path a validator error names the bad argument by: `Path: .dueDate`, or `Path: .filter.actor` when nested. */
const ARGUMENT_PATH_PATTERN = /Path: ((?:\.[A-Za-z_$][\w$]*)+)/;
/** The field a validator error names when the object lacks it, and then carries no path. */
const MISSING_FIELD_PATTERN = /missing the required field `([^`]+)`/;
const ARGUMENT_ERROR_PREFIX = "ArgumentValidationError: ";
const PATH_SEPARATOR = ".";
const ALTERNATIVE_JOIN = " or ";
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

/** A leaf flag's message: its format and an example, so the agent can retype the value. */
function leafMessage(spec: ArgumentSpec): string {
	return `--${spec.flag} did not take this value. Use ${placeholderOf(spec)}, e.g. ${exampleOf(spec)}.`;
}

/** A union's message: the flags it takes, one per member. */
function groupMessage(group: ArgumentSpec): string {
	const alternatives = (group.members ?? []).map((member) => memberFlagOf(group, member));
	return `Use one of ${alternatives.join(ALTERNATIVE_JOIN)}.`;
}

/** The message for a path the validator named: its first segment is the arg, its second a member field of a union. */
function pathMessage(segments: readonly string[], specs: readonly ArgumentSpec[]): string | undefined {
	const [head, next] = segments;
	const spec = specs.find((item) => item.name === head);
	if (spec === undefined) return undefined;
	if (spec.kind !== "group") return leafMessage(spec);
	const member = (spec.members ?? []).flatMap((item) => item.fields).find((field) => field.name === next);
	return member === undefined ? groupMessage(spec) : leafMessage(member);
}

/** The flag message for a server rejection, or undefined when no flag of the command matches it. */
function flagMessage(text: string, specs: readonly ArgumentSpec[]): string | undefined {
	const path = ARGUMENT_PATH_PATTERN.exec(text)?.[1];
	if (path !== undefined) return pathMessage(path.slice(PATH_SEPARATOR.length).split(PATH_SEPARATOR), specs);
	const missing = MISSING_FIELD_PATTERN.exec(text)?.[1];
	const spec = missing === undefined ? undefined : leafSpecsOf(specs).find((item) => item.name === missing);
	return spec === undefined ? undefined : `Missing --${spec.flag}.`;
}

/** The server's own first sentence, e.g. `Value does not match validator.`, for a rejection no flag matches. */
function serverSentence(text: string): string {
	const start = text.indexOf(ARGUMENT_ERROR);
	const sentence = start === -1 ? "" : text.slice(start + ARGUMENT_ERROR_PREFIX.length).split("\n")[0] ?? "";
	return sentence.trim() === "" ? "J-OS did not accept these arguments." : sentence.trim();
}

/** A server rejection of an argument names the flag that took the value, with the format that flag takes. */
function argumentFailure(text: string, specs: readonly ArgumentSpec[]): CliError {
	return new CliError(flagMessage(text, specs) ?? serverSentence(text), EXIT_FAILED, { code: ARGUMENT_INVALID_CODE });
}

/** Maps a failed Convex call to a CLI error.
 *  A ConvexError maps by its code. A call the server rejects on its arguments is a
 *  failure with code ArgumentInvalid, naming the flag when the command's specs are given.
 *  A transport failure means J-OS could not be
 *  reached: exit 5, retryable. Any other error is the server failing: exit 1, not retryable. */
export function callFailure(cause: unknown, specs: readonly ArgumentSpec[] = []): CliError {
	if (cause instanceof ConvexError) return refusal(cause.data);
	const text = describe(cause);
	if (text.includes(ARGUMENT_ERROR)) return argumentFailure(text, specs);
	if (isTransportFailure(cause)) return networkError(cause);
	return new CliError(SERVER_FAILED_MESSAGE, EXIT_FAILED, {
		code: SERVER_FAILED_CODE,
		retryable: false,
	});
}
