// Help screens: root, module, command, and --all. Every screen ends with a `next:` line.
import type { Result } from "neverthrow";

import type { CliError } from "./cliError.ts";
import { type CliCommand, type CliManifest, type CliModule, needsApproval, nextOf } from "./manifest.ts";
import { argumentSpecs, type ArgumentSpec } from "./flags.ts";
import { cliCommand, SIGN_IN_COMMAND, verbOf } from "./names.ts";

const NEXT_PREFIX = "next: ";
const NEXT_SEPARATOR = " · ";
const INDENT = "  ";
const WHEN_INDENT = "      ";
const LIMIT_FLAG = "limit";
const SIGN_IN_HEADLINE = `Sign in first: ${SIGN_IN_COMMAND}`;
const PLACEHOLDER_BY_KIND: Record<ArgumentSpec["kind"], string> = {
	id: "<id>",
	string: "<text>",
	number: "<number>",
	boolean: "",
	json: "'<json>'",
	choice: "<word>",
};
const NAME_OR_ID_PLACEHOLDER = "<id or name>";
const GLOBAL_FLAG_LINES: readonly string[] = [
	"Global flags:",
	`${INDENT}--json                 one JSON document, server values as they are`,
	`${INDENT}--full                 every field of each list item, times absolute`,
	`${INDENT}--limit <n>            items to show in a list (default 20)`,
	`${INDENT}--deployment dev|prod  which J-OS deployment to use`,
	`${INDENT}--all                  every command, on one screen`,
	`${INDENT}--help                 help for the screen you are on`,
];

/** The `next:` line that closes a screen or an output. */
export function nextLine(items: readonly string[]): string {
	return `${NEXT_PREFIX}${items.join(NEXT_SEPARATOR)}`;
}

function padded(texts: readonly string[]): number {
	return Math.max(0, ...texts.map((text) => text.length));
}

/** The screen for `jfloor login` and any command that needs a session, when there is none. */
export function signInScreen(): string[] {
	return [SIGN_IN_HEADLINE, nextLine([SIGN_IN_COMMAND])];
}

export function rootScreen(manifest: CliManifest): string[] {
	const width = padded(manifest.modules.map((module) => module.id));
	return [
		"jfloor: J-OS board work from the command line.",
		"",
		"Sign in:",
		`${INDENT}${"login".padEnd(width)}  sign this machine in to J-OS`,
		"",
		"Modules:",
		...manifest.modules.flatMap((module) => [
			`${INDENT}${module.id.padEnd(width)}  ${module.describe}`,
			`${WHEN_INDENT}${module.whenToUse}`,
		]),
		"",
		...GLOBAL_FLAG_LINES,
		"",
		nextLine(["jfloor <module> --help", "jfloor --help --all"]),
	];
}

export function allScreen(manifest: CliManifest): string[] {
	const width = padded(manifest.commands.map((entry) => cliCommand(entry.command)));
	return [
		"Every command:",
		...manifest.commands.map(
			(entry) =>
				`${INDENT}${cliCommand(entry.command).padEnd(width)}  ${entry.describe}`
		),
		"",
		nextLine(["jfloor --help"]),
	];
}

function commandsOf(manifest: CliManifest, module: CliModule): CliCommand[] {
	return manifest.commands.filter((entry) => entry.module === module.id);
}

export function moduleScreen(manifest: CliManifest, module: CliModule): string[] {
	const commands = commandsOf(manifest, module);
	if (commands.length === 0)
		return [
			`jfloor ${module.id}: ${module.describe}`,
			module.whenToUse,
			"",
			"This module has no commands yet.",
			"",
			nextLine(["jfloor --help"]),
		];
	const width = padded(commands.map((entry) => verbOf(entry.command)));
	return [
		`jfloor ${module.id}: ${module.describe}`,
		module.whenToUse,
		"",
		"Commands:",
		...commands.map(
			(entry) => `${INDENT}${verbOf(entry.command).padEnd(width)}  ${entry.describe}`
		),
		"",
		nextLine([`jfloor ${module.id} <command> --help`, "jfloor --help"]),
	];
}

/** An id arg of a name table also takes a name, so its placeholder says so. */
function placeholderOf(spec: ArgumentSpec): string {
	if (spec.kind === "id" && spec.resolvable === true) return NAME_OR_ID_PLACEHOLDER;
	if (spec.kind === "choice") return `<${(spec.choices ?? []).join("|")}>`;
	return PLACEHOLDER_BY_KIND[spec.kind];
}

function shapeOf(spec: ArgumentSpec): string {
	if (spec.kind === "boolean") return `--${spec.flag} | --no-${spec.flag}`;
	return `--${spec.flag} ${placeholderOf(spec)}`;
}

function flagLine(spec: ArgumentSpec): string {
	const requirement = spec.optional ? "optional" : "required";
	return `${INDENT}${shapeOf(spec)}  ${requirement}`;
}

function exampleLine(entry: CliCommand, specs: readonly ArgumentSpec[]): string {
	const parts = specs
		.filter((spec) => !spec.optional)
		.map((spec) => (spec.kind === "boolean" ? `--${spec.flag}` : shapeOf(spec)));
	return ["example:", cliCommand(entry.command), ...parts].join(" ");
}

function alsoLine(specs: readonly ArgumentSpec[]): string {
	const hasOwnLimit = specs.some((spec) => spec.name === LIMIT_FLAG);
	const flags = hasOwnLimit
		? "--json, --full, --deployment dev|prod"
		: "--json, --full, --limit <n>, --deployment dev|prod";
	const note = hasOwnLimit ? " (--limit is this command's own argument)" : "";
	return `Also: ${flags}${note}`;
}

export function commandScreen(entry: CliCommand): Result<string[], CliError> {
	return argumentSpecs(entry.args).map((specs) => commandLines(entry, specs));
}

function commandLines(entry: CliCommand, specs: readonly ArgumentSpec[]): string[] {
	const approval = needsApproval(entry)
		? [`Needs a board member's approval (${(entry.approval ?? []).join(", ")}).`]
		: [];
	const flags = specs.length === 0 ? [`${INDENT}(none)`] : specs.map((spec) => flagLine(spec));
	const followUps = nextOf(entry);
	return [
		cliCommand(entry.command),
		entry.describe,
		entry.whenToUse,
		...approval,
		"",
		"Flags:",
		...flags,
		alsoLine(specs),
		"",
		exampleLine(entry, specs),
		nextLine(followUps),
	];
}
