// The `next:` items for every failure. One mapping, so an agent always gets the same kind of hint.
// Items are bare commands: help.ts `nextLine` adds the call's deployment flag.
import type { CliError } from "./cliError.ts";
import { MANIFEST_INVALID_CODE } from "./cliError.ts";
import {
	EXIT_APPROVAL_NEEDED,
	EXIT_NETWORK,
	EXIT_NOT_SIGNED_IN,
	EXIT_OUT_OF_DATE,
} from "./exitCodes.ts";
import { CLI_NAME, cliCommand, moduleHelp, SIGN_IN_COMMAND } from "./names.ts";
import { ENDPOINTS_INVALID_CODE } from "./hostedEndpoints.ts";

/**
 * Where a failure happened. `module` and `command` are the words the call named; `argv` is
 * the call as typed, so a retry can echo it; `manifest` marks a failure loading the command list.
 */
export type FailureTarget = {
	module?: string | undefined;
	command?: string | undefined;
	argv?: readonly string[] | undefined;
	manifest?: boolean | undefined;
};

const PULL_NEXT = "git pull";
// A manifest the CLI cannot read, or an endpoints file from the checkout: only a pull can fix either.
const PULL_CODES: ReadonlySet<string> = new Set([
	MANIFEST_INVALID_CODE,
	ENDPOINTS_INVALID_CODE,
]);
const ROOT_HELP = `${CLI_NAME} --help`;
const CLI_NOT_EXPOSED_CODE = "CliNotExposed";
const SAFE_WORD = /^[\w@%+=:,./-]+$/;
const SINGLE_QUOTE = "'";
const QUOTED_QUOTE = "'\\''";

/** A word as a shell reads it back: left bare when plain, single-quoted otherwise. */
export function quoteWord(word: string): string {
	if (SAFE_WORD.test(word)) return word;
	return `${SINGLE_QUOTE}${word.split(SINGLE_QUOTE).join(QUOTED_QUOTE)}${SINGLE_QUOTE}`;
}

function helpLine(target: FailureTarget | undefined): string {
	if (target?.module === undefined) return ROOT_HELP;
	if (target.command === undefined) return moduleHelp(target.module);
	return `${commandLine(target.module, target.command)} --help`;
}

function commandLine(module: string, command: string): string {
	return cliCommand(`${module}.${command}`);
}

/** The CLI line for these words as typed: each word shell-quoted when it needs it. */
export function typedLine(words: readonly string[]): string {
	return [CLI_NAME, ...words.map((word) => quoteWord(word))].join(" ");
}

/** The call that failed, as typed, so the retry is the same call. */
function retryLine(target: FailureTarget | undefined): string {
	if (target?.argv !== undefined) return typedLine(target.argv);
	if (target?.module === undefined) return ROOT_HELP;
	if (target.command === undefined) return `${CLI_NAME} ${target.module}`;
	return commandLine(target.module, target.command);
}

/** The items for the `next:` line that closes a failure. */
export function failureNext(error: CliError, target?: FailureTarget): string[] {
	if (error.next !== undefined) return error.next;
	// A manifest the CLI cannot read, or a CLI that J-OS does not expose: no help screen can help.
	if (PULL_CODES.has(error.code)) return [PULL_NEXT];
	if (error.code === CLI_NOT_EXPOSED_CODE) return [SIGN_IN_COMMAND];
	switch (error.exitCode) {
		case EXIT_NOT_SIGNED_IN:
			return [SIGN_IN_COMMAND];
		case EXIT_APPROVAL_NEEDED:
			// Only a call that the approval flow did not hold can get here: its help says so.
			return [helpLine(target)];
		case EXIT_OUT_OF_DATE:
			return [PULL_NEXT];
		case EXIT_NETWORK:
			return [retryLine(target)];
		default:
			// A manifest the CLI could not load has no help screen to offer: its retry is the way out.
			return [
				target?.manifest === true
					? retryLine(target)
					: helpLine(target),
			];
	}
}
