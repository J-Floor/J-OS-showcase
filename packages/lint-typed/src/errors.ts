/** Any thrown or rejected value as an Error, so a Result carries one kind of failure. */
export function toError(cause: unknown): Error {
	return cause instanceof Error ? cause : new Error(String(cause));
}
