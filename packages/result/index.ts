// Helpers for neverthrow Results shared by every package.
import { err, ok, Result, ResultAsync } from "neverthrow";

/** A bug, not an expected failure: stops with `message`, as Rust's `panic!`
 *  does. An expected failure returns `err(...)` instead. In a Convex function
 *  the message is redacted for the client. */
export function invariant(
	condition: unknown,
	message: string
): asserts condition {
	// tsgolint-disable-next-line no-throw -- invariant is the one throw for a bug; every other failure is a Result
	if (!condition) throw new Error(message);
}

/**
 * Runs `run`, turning a throw or rejection (sync or async) into
 * `toError(cause)`; a Result `run` returns is passed through. Use it at the
 * boundary of a step that must not take its caller down.
 */
export async function guarded<Value, Failure, Mapped>(
	run: () => Promise<Result<Value, Failure>>,
	toError: (cause: unknown) => Mapped
): Promise<Result<Value, Failure | Mapped>> {
	const settled = await ResultAsync.fromPromise(
		(async () => run())(),
		toError
	);
	return settled.andThen((result) => result);
}

/** A thrown value as an Error: an Error as it is, anything else as its text. */
export function toError(cause: unknown): Error {
	return cause instanceof Error ? cause : new Error(String(cause));
}

/** Why a string did not parse as JSON. It carries no text, as the input may
 *  be private. */
export type InvalidJson = "InvalidJson";

/** `JSON.parse` as a Result: `Err("InvalidJson")` for text that is not JSON. */
export const parseJson = Result.fromThrowable(
	(text: string): unknown => JSON.parse(text),
	(): InvalidJson => "InvalidJson"
);

/** Why a string did not parse as a URL. */
export type InvalidUrl = "InvalidUrl";

/** `new URL` as a Result: `Err("InvalidUrl")` for text it cannot parse. */
export const parseUrl = Result.fromThrowable(
	(text: string) => new URL(text),
	(): InvalidUrl => "InvalidUrl"
);

/** Drops `result` on purpose: its failure needs no handling (decoration,
 *  best-effort storage). The lint rule that bans a dropped Result accepts
 *  this call as its use, when the Result is passed in directly; a Result
 *  first stored in a variable is still reported. */
export function ignore(result: Result<unknown, unknown>): void {
	result.unwrapOr(null);
}

/** Free text as stored and shown: trimmed; blank or null clears it (null),
 *  and not given (undefined) leaves it. The one text rule the server and the
 *  inputs share. */
export function normalizeText(
	raw: string | null | undefined
): string | null | undefined {
	if (raw === undefined) return undefined;
	const text = raw?.trim() ?? "";
	return text === "" ? null : text;
}

/** A required text: trimmed, and refused with `error` when blank. */
export function requiredText<Failure>(
	raw: string,
	error: Failure
): Result<string, Failure> {
	const text = raw.trim();
	return text === "" ? err(error) : ok(text);
}
