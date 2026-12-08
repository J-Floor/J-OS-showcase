import type { Result } from "neverthrow";

/** The value of an Ok result from a promise. */
export function unwrap<Value, Failure>(
	pending: Promise<Result<Value, Failure>>
): Promise<Value> {
	return pending.then((result) => result._unsafeUnwrap());
}

/** The error of an Err result from a promise. */
export function unwrapErr<Value, Failure>(
	pending: Promise<Result<Value, Failure>>
): Promise<Failure> {
	return pending.then((result) => result._unsafeUnwrapErr());
}
