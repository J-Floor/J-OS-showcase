// Help screens: root, module, command, and --all. Every screen ends with a `next:` line.
import type { Result } from "neverthrow";

import type { CliError } from "./cliError.ts";
import {
	DEFAULT_DEPLOYMENT,
	DEPLOYMENT_CHOICES,
	DEPLOYMENT_FLAG,
	DEPLOYMENT_FLAG_PREFIX,
	type Deployment,
	deployment as resolveDeployment,
} from "./config.ts";
import { type CliCommand, type CliManifest, type CliModule, needsApproval, nextOf, needsArgs, runnableOf } from "./manifest.ts";
import { type ArgumentSpec, argumentSpecs, hasOwnLimit, memberFlagOf } from "./flags.ts";
import { examplePositionsOf, exampleOf, placeholderOf } from "./flagKinds.ts";
import {
	APPROVAL_VERB,
	CLI_NAME,
	cliCommand,
	LOGIN_VERB,
	LOGOUT_VERB,
	ROOT_HELP,
	SHOW_VERB,
	verbHelp,
	verbOf,
	WAIT_VERB,
} from "./names.ts";

const NEXT_PREFIX = "next: ";
const NEXT_SEPARATOR = " · ";
const INDENT = "  ";
const WHEN_INDENT = "      ";
const DEPLOYMENT_USAGE = `${DEPLOYMENT_FLAG} ${DEPLOYMENT_CHOICES}`;
const CLIENT_WORDS_SEPARATOR = " ";
const SHELL_QUOTE = "'";
const SHELL_SPACE = /\s/;

/**
 * The global flags of the call a screen or output answers. `deployment` is the call's deployment;
 * `bare` is what a bare command resolves to in the same environment. A `next:` line carries the
 * flag only when the two differ, so following it runs on the same deployment.
 */
export type CarriedFlags = { deployment: Deployment; bare: Deployment };

/** The carried flags of a call that resolved to `target`, in the environment it ran in. */
export function carriedFlagsOf(target: Deployment, environment: Record<string, string | undefined>): CarriedFlags {
	const bare = resolveDeployment(undefined, environment).unwrapOr(DEFAULT_DEPLOYMENT);
	return { deployment: target, bare };
}

/** The words of a typed line, as a shell reads them: single quotes group a word, and are removed. */
function shellWordsOf(line: string): string[] {
	const words: string[] = [];
	let word = "";
	let isInQuotes = false;
	let hasWord = false;
	for (const char of line) {
		if (char === SHELL_QUOTE) {
			isInQuotes = !isInQuotes;
			hasWord = true;
		} else if (!isInQuotes && SHELL_SPACE.test(char)) {
			if (hasWord) words.push(word);
			word = "";
			hasWord = false;
		} else {
			word += char;
			hasWord = true;
		}
	}
	if (hasWord) words.push(word);
	return words;
}

/** True when a typed line already names a deployment as a whole word, so the carried flag is not added. */
function namesDeployment(line: string): boolean {
	return shellWordsOf(line).some((word) => word === DEPLOYMENT_FLAG || word.startsWith(DEPLOYMENT_FLAG_PREFIX));
}

/** The groups the root screen lists the client verbs under, in order. */
const CLIENT_GROUPS = ["Sign in", "Approvals"] as const;

/** A verb the CLI answers itself, without a command from the server's list. */
export type ClientVerb = {
	/** The words after `jfloor`, e.g. "approval wait". */
	words: string;
	/** The group it is listed under on the root screen. */
	group: (typeof CLIENT_GROUPS)[number];
	/** The usage line: the first line of its help. */
	usage: string;
	/** One sentence, listed next to the words. */
	describe: string;
	/** Lines after the description on its own help screen. */
	details: readonly string[];
	/** Where a call of this verb should go next. */
	next: readonly string[];
};

/** The verbs the CLI answers itself: help, `--help --all` and each verb's own `--help` all read this table. */
export const CLIENT_VERBS: readonly ClientVerb[] = [
	{
		words: LOGIN_VERB,
		group: "Sign in",
		usage: `${CLI_NAME} ${LOGIN_VERB} [${DEPLOYMENT_USAGE}]`,
		describe: "sign this machine in to J-OS",
		details: [
			"Prints a link for a board member to approve in J floor. An agent gives the link to the human and never opens it.",
			"Refuses when this machine is already signed in on this deployment; end that sign-in with logout first.",
		],
		next: [ROOT_HELP],
	},
	{
		words: LOGOUT_VERB,
		group: "Sign in",
		usage: `${CLI_NAME} ${LOGOUT_VERB} [${DEPLOYMENT_USAGE}]`,
		describe: "end this machine's J-OS sign-in",
		details: [
			"Ends the session on J-OS and clears the stored login and the stored approvals of that deployment.",
		],
		next: [verbHelp(LOGIN_VERB)],
	},
	{
		words: `${APPROVAL_VERB} ${WAIT_VERB}`,
		group: "Approvals",
		usage: `${CLI_NAME} ${APPROVAL_VERB} ${WAIT_VERB} <id>`,
		describe: "wait for a held command's approval, then run the approved calls",
		details: ["The <id> is the approval id a held command printed."],
		next: [verbHelp(`${APPROVAL_VERB} ${SHOW_VERB}`)],
	},
	{
		words: `${APPROVAL_VERB} ${SHOW_VERB}`,
		group: "Approvals",
		usage: `${CLI_NAME} ${APPROVAL_VERB} ${SHOW_VERB} <id>`,
		describe: "show an approval's state and each call's status; does not wait",
		details: ["The <id> is the approval id a held command printed."],
		next: [verbHelp(`${APPROVAL_VERB} ${WAIT_VERB}`)],
	},
];

/** The client verb a list of words names, or undefined. `words` is the words after `jfloor`. */
export function clientVerbOf(words: readonly string[]): ClientVerb | undefined {
	const joined = words.join(CLIENT_WORDS_SEPARATOR);
	return CLIENT_VERBS.find((verb) => verb.words === joined);
}

/** The help screen for one client verb: `jfloor logout --help`. */
export function clientVerbScreen(verb: ClientVerb, carried: CarriedFlags): string[] {
	return [verb.usage, verb.describe, "", ...verb.details, "", nextLine(verb.next, carried)];
}
const GLOBAL_FLAG_LINES: readonly string[] = [
	"Global flags:",
	`${INDENT}--json                 one JSON document: server values, times as ISO 8601`,
	`${INDENT}--full                 every field of each list item, times absolute`,
	`${INDENT}--limit <n>            items to show in a list (default 20)`,
	`${INDENT}--deployment ${DEPLOYMENT_CHOICES}  which J-OS deployment to use`,
	`${INDENT}--all                  every command, on one screen`,
	`${INDENT}--help                 help for the screen you are on`,
];

/**
 * The `next:` items, each carrying the call's `--deployment` when it differs from the bare command's.
 * Only `jfloor` commands carry it: a line that names some other program (git) is left as it is.
 * Every hint goes through here (screens, outputs, failures, approvals, login, logout).
 */
export function withCarried(items: readonly string[], carried: CarriedFlags): string[] {
	const isCarried = carried.deployment !== carried.bare;
	return items.map((item) => {
		const isJfloor = item === CLI_NAME || item.startsWith(`${CLI_NAME} `);
		if (!isCarried || !isJfloor || namesDeployment(item)) return item;
		return `${item} ${DEPLOYMENT_FLAG} ${carried.deployment}`;
	});
}

/** The `next:` line that closes a screen or an output. */
export function nextLine(items: readonly string[], carried: CarriedFlags): string {
	return `${NEXT_PREFIX}${withCarried(items, carried).join(NEXT_SEPARATOR)}`;
}

function padded(texts: readonly string[]): number {
	return Math.max(0, ...texts.map((text) => text.length));
}

/** The client verbs of one group, each as a line: words, padded, then its description. */
function clientVerbLines(group: ClientVerb["group"]): string[] {
	const verbs = CLIENT_VERBS.filter((verb) => verb.group === group);
	const width = padded(verbs.map((verb) => verb.words));
	return verbs.map(
		(verb) => `${INDENT}${verb.words.padEnd(width)}  ${verb.describe}`
	);
}

/** The module a client verb belongs to: the first of its words. */
function moduleWordOf(verb: ClientVerb): string {
	return verb.words.split(CLIENT_WORDS_SEPARATOR)[0] ?? verb.words;
}

/** The client verbs of one module, e.g. `approval wait` and `approval show` for `approval`. */
function clientVerbsOf(moduleId: string): ClientVerb[] {
	return CLIENT_VERBS.filter((verb) => moduleWordOf(verb) === moduleId);
}

/** A module the server lists no commands for, but the CLI answers with client verbs: the root lists it under its group, not as a module. */
function isClientOnly(manifest: CliManifest, module: CliModule): boolean {
	return commandsOf(manifest, module).length === 0 && clientVerbsOf(module.id).length > 0;
}

export function rootScreen(manifest: CliManifest, carried: CarriedFlags): string[] {
	const modules = manifest.modules.filter((module) => !isClientOnly(manifest, module));
	const width = padded(modules.map((module) => module.id));
	return [
		"jfloor: J-OS board work from the command line.",
		"",
		...CLIENT_GROUPS.flatMap((group) => [`${group}:`, ...clientVerbLines(group), ""]),
		"Modules:",
		...modules.flatMap((module) => [
			`${INDENT}${module.id.padEnd(width)}  ${module.describe}`,
			`${WHEN_INDENT}${module.whenToUse}`,
		]),
		"",
		...GLOBAL_FLAG_LINES,
		"",
		nextLine([`${ROOT_HELP} --all`], carried),
	];
}

export function allScreen(manifest: CliManifest, carried: CarriedFlags): string[] {
	const words = [
		...CLIENT_VERBS.map((verb) => `${CLI_NAME} ${verb.words}`),
		...manifest.commands.map((entry) => cliCommand(entry.command)),
	];
	const width = padded(words);
	return [
		"Every command:",
		...CLIENT_VERBS.map((verb) => {
			const words = `${CLI_NAME} ${verb.words}`;
			return `${INDENT}${words.padEnd(width)}  ${verb.describe}`;
		}),
		...manifest.commands.map(
			(entry) =>
				`${INDENT}${cliCommand(entry.command).padEnd(width)}  ${entry.describe}`
		),
		"",
		nextLine([ROOT_HELP], carried),
	];
}

function commandsOf(manifest: CliManifest, module: CliModule): CliCommand[] {
	return manifest.commands.filter((entry) => entry.module === module.id);
}

/** The command a module's help points at first: its list command that needs no flag, else any list command, else its first. */
function firstCommandOf(commands: readonly CliCommand[]): CliCommand | undefined {
	return commands.find((command) => command.row !== undefined && !needsArgs(command)) ?? commands.find((command) => command.row !== undefined) ?? commands[0];
}

export function moduleScreen(manifest: CliManifest, module: CliModule, carried: CarriedFlags): string[] {
	const commands = commandsOf(manifest, module);
	const verbs = clientVerbsOf(module.id);
	if (commands.length === 0 && verbs.length === 0)
		return [
			`jfloor ${module.id}: ${module.describe}`,
			module.whenToUse,
			"",
			"This module has no commands yet.",
			"",
			nextLine([ROOT_HELP], carried),
		];
	// A client verb is listed by its last word: `approval wait` under `approval`, as `wait`.
	const listed = [
		...verbs.map((verb) => ({ word: verb.words.slice(module.id.length + CLIENT_WORDS_SEPARATOR.length), describe: verb.describe })),
		...commands.map((entry) => ({ word: verbOf(entry.command), describe: entry.describe })),
	];
	const width = padded(listed.map((item) => item.word));
	const firstCommand = firstCommandOf(commands);
	const firstNext = firstCommand === undefined ? `${CLI_NAME} ${verbs[0]?.words ?? ""} --help`.trim() : runnableOf(firstCommand.command, manifest.commands);
	return [
		`jfloor ${module.id}: ${module.describe}`,
		module.whenToUse,
		"",
		"Commands:",
		...listed.map((item) => `${INDENT}${item.word.padEnd(width)}  ${item.describe}`),
		"",
		nextLine([firstNext, ROOT_HELP], carried),
	];
}

/** The shape of one flag in help: `--due-date <YYYY-MM-DD>`. A boolean shows both forms; a clearable flag adds `--no-<flag>`. */
function shapeOf(spec: ArgumentSpec): string {
	if (spec.kind === "boolean") return `--${spec.flag} | --no-${spec.flag}`;
	const value = `--${spec.flag} ${placeholderOf(spec)}`;
	return spec.clearable === true ? `${value} | --no-${spec.flag}` : value;
}

/** The flag line of a spec: its shape, whether it is required, and an example value (`position` tells a start from an end). */
function flagLine(spec: ArgumentSpec, position: number): string {
	const requirement = spec.optional ? "optional" : "required";
	const example = spec.kind === "boolean" ? "" : `  e.g. ${quoteForShell(exampleOf(spec, position))}`;
	return `${INDENT}${shapeOf(spec)}  ${requirement}${example}`;
}

/** A group's flag lines: the tag flag, then each member's flags under the tag or the member's first flag. */
function groupLines(spec: ArgumentSpec): string[] {
	const members = spec.members ?? [];
	const header = spec.tagKey === undefined
		? `${INDENT}one of the member groups below`
		: `${INDENT}--${spec.flag} ${(spec.choices ?? []).join("|")}  ${spec.optional ? "optional" : "required"}`;
	return [
		header,
		...members.map((member) => {
			const flags = member.fields.map((field) => shapeOf(field)).join(", ");
			return `${WHEN_INDENT}${memberFlagOf(spec, member)}: ${flags === "" ? "(no more flags)" : flags}`;
		}),
	];
}

/** The flag lines of a command's specs: a group takes its own lines. */
function flagLinesOf(specs: readonly ArgumentSpec[]): string[] {
	const positions = examplePositionsOf(specs);
	return specs.flatMap((spec) => (spec.kind === "group" ? groupLines(spec) : [flagLine(spec, positions.get(spec.name) ?? 0)]));
}

/** The example words of one required flag: a group shows its first member, with the member's required flags. */
function exampleWordsOf(spec: ArgumentSpec, position = 0): string[] {
	if (spec.kind === "boolean") return [`--${spec.flag}`];
	if (spec.kind !== "group") return [`--${spec.flag} ${quoteForShell(exampleOf(spec, position))}`];
	const [member] = spec.members ?? [];
	const tag = member?.tag === undefined || spec.tagKey === undefined ? [] : [`--${spec.flag} ${member.tag}`];
	return [...tag, ...(member?.fields ?? []).filter((field) => !field.optional).flatMap((field) => exampleWordsOf(field))];
}

/** The example line: the command and each required flag with an example value. */
function exampleLine(entry: CliCommand, specs: readonly ArgumentSpec[]): string {
	const positions = examplePositionsOf(specs);
	const parts = specs.filter((spec) => !spec.optional).flatMap((spec) => exampleWordsOf(spec, positions.get(spec.name) ?? 0));
	return ["example:", cliCommand(entry.command), ...parts].join(" ");
}

/** An example value as a shell takes it: plain characters stand as they are; anything else is quoted (single quotes when it holds a double quote). */
function quoteForShell(value: string): string {
	if (/^[\w.:/+-]+$/.test(value)) return value;
	return value.includes('"') ? `'${value}'` : `"${value}"`;
}

function alsoLine(specs: readonly ArgumentSpec[]): string {
	const hasLimitArgument = hasOwnLimit(specs);
	const flags = hasLimitArgument
		? `--json, --full, --deployment ${DEPLOYMENT_CHOICES}`
		: `--json, --full, --limit <n>, --deployment ${DEPLOYMENT_CHOICES}`;
	const note = hasLimitArgument ? " (--limit is this command's own argument)" : "";
	return `Also: ${flags}${note}`;
}

export function commandScreen(entry: CliCommand, carried: CarriedFlags, manifest: CliManifest): Result<string[], CliError> {
	return argumentSpecs(entry.args, manifest).map((specs) => commandLines(entry, specs, carried, manifest));
}

/** The approval line of a held command, and one legend line that explains each of its tags, from the manifest's table. */
function approvalLines(entry: CliCommand, tagMeanings: Readonly<Record<string, string>>): string[] {
	if (!needsApproval(entry)) return [];
	const tags = entry.approval ?? [];
	const legend = tags.map((tag) => `(${tag}) ${tagMeanings[tag] ?? tag}`).join(" ");
	return [`Needs a board member's approval (${tags.join(", ")}).`, `Tags: ${legend}`];
}

function commandLines(entry: CliCommand, specs: readonly ArgumentSpec[], carried: CarriedFlags, manifest: CliManifest): string[] {
	const approval = approvalLines(entry, manifest.approvalTags);
	const flags = specs.length === 0 ? [`${INDENT}(none)`] : flagLinesOf(specs);
	const followUps = nextOf(entry, manifest.commands);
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
		nextLine(followUps, carried),
	];
}
