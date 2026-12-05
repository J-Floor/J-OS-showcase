import type { Result } from "neverthrow";

/** The value of an Ok result from a promise. */
export function unwrap<T, E>(pending: Promise<Result<T, E>>): Promise<T> {
	return pending.then((result) => result._unsafeUnwrap());
}

/** The error of an Err result from a promise. */
export function unwrapErr<T, E>(pending: Promise<Result<T, E>>): Promise<E> {
	return pending.then((result) => result._unsafeUnwrapErr());
}
