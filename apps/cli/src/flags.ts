// Flags, parsed with node:util parseArgs against a command's flag specs (flagSpecs.ts). A value
// reads through its kind (flagKinds.ts); a union of objects becomes the one object its flags name.
import { parseArgs, type ParseArgsConfig } from "node:util";

import { err, ok, Result } from "neverthrow";

import { CliError, describe, usageError } from "./cliError.ts";
import { parseFlagValue } from "./flagKinds.ts";
import {
	LIMIT_FLAG,
	memberFlagOf,
	hasOwnLimit,
	type ArgumentSpec,
	type GroupMember,
	isPaginationField,
	leafSpecsOf,
	PAGINATION_ARG,
} from "./flagSpecs.ts";
import { isRecord } from "./guards.ts";

export {
	argumentSpecs,
	type ArgumentKind,
	type ArgumentSpec,
	hasOwnLimit,
	leafSpecsOf,
	memberFlagOf,
	RESERVED_FLAGS,
} from "./flagSpecs.ts";

type GlobalFlags = {
	help: boolean;
	all: boolean;
	json: boolean;
	full: boolean;
	stdin: boolean;
	limit?: number | undefined;
	deployment?: string | undefined;
};

export type ParsedCall = {
	positionals: string[];
	global: GlobalFlags;
	args: Record<string, unknown>;
};

export const DEFAULT_LIMIT = 20;

/** The one required id arg of a command: the arg a call names with no batch target. Undefined when there is not exactly one. */
export function requiredIdArgumentOf(specs: readonly ArgumentSpec[]): string | undefined {
	const [only, ...rest] = specs.filter((spec) => !spec.optional && spec.kind === "id");
	return rest.length === 0 ? only?.name : undefined;
}
/** The table an arg's id points at, by the arg's name. Undefined when the arg is not an id. */
export function tableOfArgument(specs: readonly ArgumentSpec[], name: string | undefined): string | undefined {
	return specs.find((spec) => spec.name === name)?.table;
}
const DEPLOYMENT_FLAG = "deployment";
const NO_VALUE_FLAGS: readonly string[] = [
	"help",
	"h",
	"all",
	"json",
	"full",
	"stdin",
];
const VALUE_FLAGS: readonly string[] = [LIMIT_FLAG, DEPLOYMENT_FLAG];
const FLAG_PREFIX = "--";
const SHORT_HELP = "h";
const GLOBAL_OPTIONS = {
	help: { type: "boolean", short: "h" },
	all: { type: "boolean" },
	json: { type: "boolean" },
	full: { type: "boolean" },
	stdin: { type: "boolean" },
	limit: { type: "string" },
	deployment: { type: "string" },
} as const satisfies NonNullable<ParseArgsConfig["options"]>;
/** The prefix of the flag that clears a clearable flag (`--no-description`) or sets a boolean to false. */
const NEGATED_PREFIX = "no-";
const COMMAND_WORDS = 2;

/** A flag and whether parseArgs reads it as a boolean. */
type OptionSpec = { flag: string; isBoolean: boolean };

/**
 * Reads the words and global flags of a call before a command's own flags are known.
 * Before the module word only flags that take no value are allowed. After it, the
 * module and command words are the first two words that are not flag values; the
 * rest is left to `parseCall`, which knows the command's flags.
 */
export function parseGlobal(
	argv: readonly string[]
): Result<ParsedCall, CliError> {
	const words: string[] = [];
	const seen = new Map<string, string | true>();
	let index = 0;
	while (index < argv.length) {
		const token = argv[index] ?? "";
		if (!token.startsWith("-") || token === "-") {
			if (words.length < COMMAND_WORDS) words.push(token);
			index++;
			continue;
		}
		const next = takeFlag(argv, index, words.length, seen);
		if (next.isErr()) return err(next.error);
		index = next.value;
	}
	return ok({ positionals: words, global: globalFromSeen(seen), args: {} });
}

/** Records one global-looking flag. Returns the index of the next token to read. */
function takeFlag(
	argv: readonly string[],
	index: number,
	wordsBefore: number,
	seen: Map<string, string | true>
): Result<number, CliError> {
	const [name, inline] = splitFlag(argv[index] ?? "");
	if (NO_VALUE_FLAGS.includes(name)) {
		seen.set(canonical(name), true);
		return ok(index + 1);
	}
	// A known value flag is global wherever it stands: its value is read here.
	if (VALUE_FLAGS.includes(name)) {
		const value = inline ?? argv[index + 1];
		if (value === undefined)
			return err(usageError(`--${name} needs a value.`));
		seen.set(canonical(name), value);
		return ok(inline === undefined ? index + 2 : index + 1);
	}
	// Any other flag before the words is not known yet, so it is an error.
	if (wordsBefore === 0) return err(beforeWordError(name));
	// A flag after the module word is a command flag: parseCall reads it, strictly.
	return ok(index + 1);
}

function splitFlag(token: string): [string, string | undefined] {
	const body = token.startsWith(FLAG_PREFIX)
		? token.slice(FLAG_PREFIX.length)
		: token.slice(1);
	const equals = body.indexOf("=");
	return equals === -1
		? [body, undefined]
		: [body.slice(0, equals), body.slice(equals + 1)];
}

function canonical(name: string): string {
	return name === SHORT_HELP ? "help" : name;
}

function beforeWordError(name: string): CliError {
	return usageError(`Unknown flag --${name} before the command words.`);
}

function globalFromSeen(seen: ReadonlyMap<string, string | true>): GlobalFlags {
	const limit = seen.get(LIMIT_FLAG);
	const deployment = seen.get(DEPLOYMENT_FLAG);
	return {
		help: seen.has("help"),
		all: seen.has("all"),
		json: seen.has("json"),
		full: seen.has("full"),
		stdin: seen.has("stdin"),
		limit: typeof limit === "string" ? Number(limit) : undefined,
		deployment: typeof deployment === "string" ? deployment : undefined,
	};
}

/** A flag that `--no-<flag>` negates: a clearable one (cleared to null) and a boolean (set to false). */
function isNegatable(spec: ArgumentSpec): boolean {
	return spec.clearable === true || spec.kind === "boolean";
}

/** The parseArgs options a spec takes: a group's tag, and every flag of its members, each with its `no-` twin. */
function optionsOf(spec: ArgumentSpec): OptionSpec[] {
	if (spec.kind === "group")
		return [
			...(spec.tagKey === undefined ? [] : [{ flag: spec.flag, isBoolean: false }]),
			...(spec.members ?? []).flatMap((member) => member.fields.flatMap((field) => optionsOf(field))),
		];
	const option = { flag: spec.flag, isBoolean: spec.kind === "boolean" };
	return isNegatable(spec) ? [option, { flag: NEGATED_PREFIX + spec.flag, isBoolean: true }] : [option];
}

/**
 * Reads the `--no-<flag>` options after parseArgs: each is declared as its own boolean option (parseArgs
 * takes `--no-x` as a boolean option only that way, and never looks past `--`). A clearable flag becomes
 * null, a boolean false. Both forms at once is an error.
 */
function applyNegations(values: Record<string, unknown>, specs: readonly ArgumentSpec[]): Result<void, CliError> {
	for (const spec of leafSpecsOf(specs).filter((item) => isNegatable(item))) {
		const negated = NEGATED_PREFIX + spec.flag;
		const isNegated = values[negated] === true;
		values[negated] = undefined;
		if (!isNegated) continue;
		if (values[spec.flag] !== undefined) return err(usageError(`--${spec.flag} and --no-${spec.flag} cannot be used together.`));
		values[spec.flag] = spec.clearable === true ? null : false;
	}
	return ok(undefined);
}

/** Parses a whole call against one command's args. Unknown flags are errors. */
export function parseCall(
	argv: readonly string[],
	specs: readonly ArgumentSpec[]
): Result<ParsedCall, CliError> {
	const options: Record<string, { type: "boolean" | "string" }> = {
		...GLOBAL_OPTIONS,
		...Object.fromEntries(
			specs.flatMap((spec) => optionsOf(spec)).map((option) => [option.flag, { type: option.isBoolean ? "boolean" : "string" }])
		),
	};
	const parsed = Result.fromThrowable(
		() =>
			parseArgs({
				args: [...argv],
				options,
				allowPositionals: true,
				allowNegative: false,
				strict: true,
			}),
		(cause) => usageError(describe(cause))
	)();
	if (parsed.isErr()) return err(parsed.error);
	const values: Record<string, unknown> = { ...parsed.value.values };
	const negations = applyNegations(values, specs);
	if (negations.isErr()) return err(negations.error);
	const args = collectArgs(values, specs);
	if (args.isErr()) return err(args.error);
	const global = globalFlags(values, hasOwnLimit(specs));
	if (
		global.limit !== undefined &&
		(!Number.isInteger(global.limit) || global.limit < 1)
	)
		return err(usageError("--limit takes a whole number, 1 or more."));
	return ok({
		positionals: parsed.value.positionals,
		global,
		args: args.value,
	});
}

function globalFlags(
	values: Record<string, unknown>,
	hasLimitArgument: boolean
): GlobalFlags {
	const limit = typeof values.limit === "string" ? values.limit : undefined;
	return {
		help: values.help === true,
		all: values.all === true,
		json: values.json === true,
		full: values.full === true,
		stdin: values.stdin === true,
		limit: hasLimitArgument || limit === undefined ? undefined : Number(limit),
		deployment:
			typeof values.deployment === "string"
				? values.deployment
				: undefined,
	};
}

/** Whether a command is paginated: its args take the pagination options. The manifest decides, not the result. */
export function takesPagination(args: unknown): boolean {
	return isRecord(args) && isRecord(args.value) && isPaginationField(args.value[PAGINATION_ARG]);
}

/** A command's page request: the CLI sends `numItems` from --limit (or the default) and no cursor. */
export function withPagination(call: ParsedCall, args: unknown): ParsedCall {
	if (!takesPagination(args)) return call;
	return {
		...call,
		args: { ...call.args, [PAGINATION_ARG]: { numItems: limitOf(call.global), cursor: null } },
	};
}

/** The first required argument the call did not give, as the error parseCall would raise. */
export function missingArgument(
	specs: readonly ArgumentSpec[],
	args: Record<string, unknown>
): CliError | undefined {
	const spec = specs.find(
		(item) => !item.optional && args[item.name] === undefined
	);
	return spec === undefined ? undefined : missingError(spec);
}

function missingError(spec: ArgumentSpec): CliError {
	if (spec.kind === "group")
		return usageError(
			spec.tagKey === undefined
				? `Missing one of ${flagsOfMembers(spec).join(", ")}.`
				: `Missing --${spec.flag}.`,
			"ArgumentMissing"
		);
	const text =
		spec.kind === "boolean"
			? `Missing --${spec.flag} or --no-${spec.flag}.`
			: `Missing --${spec.flag}.`;
	return usageError(text, "ArgumentMissing");
}

/** The first flag of each member of an untagged union, with its dashes. */
function flagsOfMembers(group: ArgumentSpec): string[] {
	return (group.members ?? []).map((member) => memberFlagOf(group, member));
}

/** Reads one flag, or one group, from the parsed values. Undefined when an optional one was not given. */
function collectOne(values: Record<string, unknown>, spec: ArgumentSpec): Result<unknown, CliError> {
	if (spec.kind === "group") return collectGroup(values, spec);
	const raw = values[spec.flag];
	// A clearable flag cleared with --no-<flag> is null (see parseCall).
	if (spec.clearable === true && raw === null) return ok(null);
	if (raw === undefined) return spec.optional ? ok(undefined) : err(missingError(spec));
	if (spec.kind === "boolean") return ok(raw);
	return parseFlagValue(spec, typeof raw === "string" ? raw : "");
}

/** A union of objects: the one member the flags name, built as the object the server takes. */
function collectGroup(values: Record<string, unknown>, group: ArgumentSpec): Result<unknown, CliError> {
	const members = group.members ?? [];
	if (group.tagKey !== undefined) return collectTagged(values, group, members);
	return collectUntagged(values, group, members);
}

/** The flags of the given values, each once: members may share a flag. */
function givenFlags(values: Record<string, unknown>, members: readonly GroupMember[]): string[] {
	const flags = members.flatMap((member) => member.fields.map((field) => field.flag));
	return [...new Set(flags)].filter((flag) => values[flag] !== undefined);
}

/**
 * An untagged union: the member is the one whose fields cover every flag given. Members may share a
 * field (`--until`), so when several cover the call, the one whose required fields are all given wins.
 */
function collectUntagged(values: Record<string, unknown>, group: ArgumentSpec, members: readonly GroupMember[]): Result<unknown, CliError> {
	const given = givenFlags(values, members);
	if (given.length === 0) return group.optional ? ok(undefined) : err(missingError(group));
	const covering = members.filter((member) => given.every((flag) => member.fields.some((field) => field.flag === flag)));
	const complete = covering.filter((member) => member.fields.every((field) => field.optional || values[field.flag] !== undefined));
	const [member, ...others] = complete.length > 0 ? complete : covering;
	if (others.length > 0 || member === undefined) return err(usageError(`Use one of ${flagsOfMembers(group).join(" or ")}, not both.`));
	return collectMember(values, member);
}

/** A tagged union: the tag picks the member; a field of another member is an error. Members are compared by flag. */
function collectTagged(values: Record<string, unknown>, group: ArgumentSpec, members: readonly GroupMember[]): Result<unknown, CliError> {
	const tag = values[group.flag];
	const given = givenFlags(values, members);
	if (tag === undefined) {
		const [first] = given;
		if (first !== undefined) return err(usageError(`--${first} needs --${group.flag}.`));
		return group.optional ? ok(undefined) : err(missingError(group));
	}
	const member = members.find((item) => item.tag === tag);
	if (member === undefined) return err(usageError(`--${group.flag} takes one of: ${(group.choices ?? []).join(", ")}.`));
	const own = new Set(member.fields.map((field) => field.flag));
	const stray = given.find((flag) => !own.has(flag));
	if (stray !== undefined) return err(strayError(stray, group, member, members));
	return collectMember(values, member, { [group.tagKey ?? ""]: member.tag });
}

/** A flag of another member of a tagged union, given with this tag. */
function strayError(stray: string, group: ArgumentSpec, member: GroupMember, members: readonly GroupMember[]): CliError {
	const owner = members.find((item) => item.fields.some((field) => field.flag === stray));
	return usageError(`--${stray} belongs to --${group.flag} ${owner?.tag ?? ""}, not ${member.tag ?? ""}.`);
}

/** One member's fields, read in turn. A required field the member lacks is the error. */
function collectMember(values: Record<string, unknown>, member: GroupMember, start: Record<string, unknown> = {}): Result<unknown, CliError> {
	const object: Record<string, unknown> = { ...start };
	for (const field of member.fields) {
		const value = collectOne(values, field);
		if (value.isErr()) return err(value.error);
		if (value.value !== undefined) object[field.name] = value.value;
	}
	return ok(object);
}

function collectArgs(
	values: Record<string, unknown>,
	specs: readonly ArgumentSpec[]
): Result<Record<string, unknown>, CliError> {
	const args: Record<string, unknown> = {};
	for (const spec of specs) {
		const value = collectOne(values, spec);
		if (value.isErr()) return err(value.error);
		if (value.value !== undefined) args[spec.name] = value.value;
	}
	return ok(args);
}

/** No page limit: a command with its own `limit` argument shows what the server sent. */
export const UNLIMITED = Number.POSITIVE_INFINITY;

/** The page size for a list. A command with its own `limit` argument shows what the server sent. */
export function limitOf(global: GlobalFlags): number {
	if (global.limit === undefined) return DEFAULT_LIMIT;
	return Number.isInteger(global.limit) && global.limit >= 1
		? global.limit
		: DEFAULT_LIMIT;
}
