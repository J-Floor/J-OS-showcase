// What a caught failure says, for a log line or an audit row.

/** `error instanceof Error ? error.message : String(error)`: shared so a
 *  caught failure reads the same wherever it is logged or reported (the app
 *  door action's audit row). */
export function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** The caught Error's name only, for a log line where the message may carry
 *  a request URL or a recipient. */
export function errorName(error: unknown): string {
	return error instanceof Error ? error.name : "unknown";
}
