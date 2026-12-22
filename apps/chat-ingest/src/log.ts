/* oxlint-disable eslint/no-console -- the bot's logs name stages, counts and error messages, never chat text */

/** One line on the service's log. */
export function log(message: string): void {
	console.error(message);
}
