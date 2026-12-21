import type { UserFacingSocketConfig } from "@whiskeysockets/baileys";

function ignore(): void {
	// The message is dropped on purpose.
}

/**
 * The chat library logs what it receives, history included, and its default
 * logger prints it. The listener logs what a person needs itself.
 */
export const silentLogger: NonNullable<UserFacingSocketConfig["logger"]> = {
	level: "silent",
	child: () => silentLogger,
	trace: ignore,
	debug: ignore,
	info: ignore,
	warn: ignore,
	error: ignore,
};

/**
 * The encryption library prints session details straight to the console through
 * these methods. The listener itself uses only `log` and `error`.
 */
export function quietConsole(
	target: Pick<Console, "debug" | "info" | "warn">
): void {
	target.debug = ignore;
	target.info = ignore;
	target.warn = ignore;
}
