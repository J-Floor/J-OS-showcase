/** A failure nobody expected (a database that is locked, a bug); the message is the thrown Error's own, never chat text. */
export type UnexpectedError = { kind: "unexpected"; message: string };

/** The message of a caught failure, or a fixed text when it is not an Error. */
export function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : "unknown error";
}

export function unexpected(cause: unknown): UnexpectedError {
	return { kind: "unexpected", message: messageOf(cause) };
}
