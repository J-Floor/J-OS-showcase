import type { CliCommand, CliManifest } from "./manifest.ts";

// Command ids are "<module>.<verb>"; the CLI form is "jfloor <module> <verb>".
export const CLI_NAME = "jfloor";
/** The words of the verbs the CLI answers itself, before and without the server's command list. */
export const LOGIN_VERB = "login";
export const LOGOUT_VERB = "logout";
export const APPROVAL_VERB = "approval";
export const WAIT_VERB = "wait";
export const SHOW_VERB = "show";
export const SIGN_IN_COMMAND = `${CLI_NAME} ${LOGIN_VERB}`;
export const SIGN_OUT_COMMAND = `${CLI_NAME} ${LOGOUT_VERB}`;
export const ROOT_HELP = `${CLI_NAME} --help`;
const ID_SEPARATOR = ".";
const SUGGESTION_DISTANCE = 2;
const MAX_SUGGESTIONS = 3;

export function commandId(module: string, verb: string): string {
	return `${module}${ID_SEPARATOR}${verb}`;
}

export function verbOf(id: string): string {
	return id.slice(id.indexOf(ID_SEPARATOR) + 1);
}

/** The help screen for a command's words: `jfloor perks --help`, `jfloor approval show --help`. */
export function verbHelp(words: string): string {
	return `${CLI_NAME} ${words} --help`;
}

/** The help screen for one module: `jfloor perks --help`. */
export function moduleHelp(module: string): string {
	return verbHelp(module);
}

export function cliCommand(id: string): string {
	return `${CLI_NAME} ${id.replace(ID_SEPARATOR, " ")}`;
}

export function levenshtein(left: string, right: string): number {
	let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
	for (let row = 1; row <= left.length; row++) {
		const current = [row];
		for (let column = 1; column <= right.length; column++) {
			const cost = left[row - 1] === right[column - 1] ? 0 : 1;
			current[column] = Math.min(
				(current[column - 1] ?? 0) + 1,
				(previous[column] ?? 0) + 1,
				(previous[column - 1] ?? 0) + cost
			);
		}
		previous = current;
	}
	return previous[right.length] ?? 0;
}

/** Candidates within two edits of the input, closest first. */
export function suggestions(
	input: string,
	candidates: readonly string[]
): string[] {
	return candidates
		.map((candidate) => ({ candidate, distance: levenshtein(input, candidate) }))
		.filter(({ distance }) => distance <= SUGGESTION_DISTANCE)
		.sort((left, right) => left.distance - right.distance)
		.slice(0, MAX_SUGGESTIONS)
		.map(({ candidate }) => candidate);
}

/** The command a module and verb name, or undefined. Used by both the run path and the help path. */
export function findCommand(
	manifest: CliManifest,
	moduleId: string,
	verb: string
): CliCommand | undefined {
	const id = commandId(moduleId, verb);
	return manifest.commands.find((entry) => entry.command === id);
}
