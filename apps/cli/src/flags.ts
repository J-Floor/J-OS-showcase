// Flags, parsed with node:util parseArgs. A command's flags come from its args
// validator (the `exportArgs()` JSON), so a flag's type matches what the server checks.
import { parseArgs, type ParseArgsConfig } from "node:util";

import { err, ok, Result } from "neverthrow";

import {
	CliError,
	describe,
	MANIFEST_INVALID_CODE,
	usageError,
} from "./cliError.ts";
import { EXIT_FAILED } from "./exitCodes.ts";
import { isRecord } from "./guards.ts";

export type ArgumentKind = "string" | "id" | "number" | "boolean" | "json" | "choice";

export type ArgumentSpec = {
	/** The Convex argument name, e.g. `personId`. */
	name: string;
	/** The flag, e.g. `person-id`. */
	flag: string;
	kind: ArgumentKind;
	optional: boolean;
	/** The Convex table an id arg points at, e.g. `people`. Only set for id args. */
	table?: string;
	/** Set on an id arg the server can resolve from a name (the manifest marks it). */
	resolvable?: boolean;
	/** The allowed words of a choice arg: a union of string literals in the validator. */
	choices?: readonly string[];
};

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
/** Flags the CLI owns. A command argument may not take one of these names. */
export const RESERVED_FLAGS: readonly string[] = [
	"full",
	"json",
	"all",
	"help",
	"deployment",
	"limit",
	"stdin",
];
const LIMIT_FLAG = "limit";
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

/** The Convex name of the pagination argument. A command that takes it is paged by the CLI. */
const PAGINATION_ARG = "paginationOpts";

type ValidatorField = {
	fieldType?: { type?: unknown; tableName?: unknown; value?: unknown };
	optional?: unknown;
	resolvable?: unknown;
};

function toFlag(name: string): string {
	// oxlint-disable-next-line no-restricted-properties -- a flag name is a CLI token, not UI text
	return name.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

function tableOf(field: ValidatorField): string | undefined {
	const table = field.fieldType?.tableName;
	return typeof table === "string" ? table : undefined;
}

/** The words of a union of string literals, e.g. `"people" | "perks"`. Undefined for any other union. */
function choicesOf(field: ValidatorField): string[] | undefined {
	const members = field.fieldType?.value;
	if (field.fieldType?.type !== "union" || !Array.isArray(members)) return undefined;
	const words = members.map((member: unknown) =>
		isRecord(member) && member.type === "literal" && typeof member.value === "string" ? member.value : undefined
	);
	const literals = words.filter((word): word is string => word !== undefined);
	return literals.length > 0 && literals.length === words.length ? literals : undefined;
}

function kindOf(field: ValidatorField): ArgumentKind {
	const type = field.fieldType?.type;
	if (type === "id") return "id";
	if (choicesOf(field) !== undefined) return "choice";
	if (type === "string") return "string";
	if (type === "number" || type === "float64" || type === "int64")
		return "number";
	if (type === "boolean") return "boolean";
	return "json";
}

/**
 * The flags a command takes, read from its args validator JSON. An argument may
 * not use a reserved flag, which is a manifest error; `limit` is the one exception
 * a command may define itself, and then the display `--limit` is not offered for that command.
 */
export function argumentSpecs(args: unknown): Result<ArgumentSpec[], CliError> {
	if (!isRecord(args) || !isRecord(args.value)) return ok([]);
	const specs: ArgumentSpec[] = [];
	for (const [name, field] of Object.entries(args.value)) {
		// The CLI fills the pagination argument itself (see withPagination), so no flag is offered.
		if (name === PAGINATION_ARG && isPaginationField(field)) continue;
		const spec = specOf(name, isRecord(field) ? field : {});
		if (spec.isErr()) return err(spec.error);
		specs.push(spec.value);
	}
	return ok(specs);
}

/** The flag spec of one argument. A name the CLI reserves is a manifest error. */
function specOf(name: string, validator: ValidatorField): Result<ArgumentSpec, CliError> {
	const flag = toFlag(name);
	if (RESERVED_FLAGS.includes(flag) && flag !== LIMIT_FLAG)
		return err(
			new CliError(
				`Command argument "${name}" uses the reserved flag --${flag}. Rename the argument.`,
				EXIT_FAILED,
				{ code: MANIFEST_INVALID_CODE }
			)
		);
	const kind = kindOf(validator);
	const table = kind === "id" ? tableOf(validator) : undefined;
	const choices = kind === "choice" ? choicesOf(validator) : undefined;
	return ok({
		name,
		flag,
		kind,
		optional: validator.optional === true,
		...(table === undefined ? {} : { table }),
		...(choices === undefined ? {} : { choices }),
		...(validator.resolvable === true && { resolvable: true }),
	});
}

const COMMAND_WORDS = 2;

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

function optionFor(spec: ArgumentSpec): { type: "boolean" | "string" } {
	return { type: spec.kind === "boolean" ? "boolean" : "string" };
}

/** Parses a whole call against one command's args. Unknown flags are errors. */
export function parseCall(
	argv: readonly string[],
	specs: readonly ArgumentSpec[]
): Result<ParsedCall, CliError> {
	const options: Record<string, { type: "boolean" | "string" }> = {
		...GLOBAL_OPTIONS,
		...Object.fromEntries(
			specs.map((spec) => [spec.flag, optionFor(spec)])
		),
	};
	const parsed = Result.fromThrowable(
		() =>
			parseArgs({
				args: [...argv],
				options,
				allowPositionals: true,
				allowNegative: true,
				strict: true,
			}),
		(cause) => usageError(describe(cause))
	)();
	if (parsed.isErr()) return err(parsed.error);
	const values: Record<string, unknown> = parsed.value.values;
	const args = collectArgs(values, specs);
	if (args.isErr()) return err(args.error);
	const hasOwnLimit = specs.some((spec) => spec.flag === LIMIT_FLAG);
	const global = globalFlags(values, hasOwnLimit);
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
	hasOwnLimit: boolean
): GlobalFlags {
	const limit = typeof values.limit === "string" ? values.limit : undefined;
	return {
		help: values.help === true,
		all: values.all === true,
		json: values.json === true,
		full: values.full === true,
		stdin: values.stdin === true,
		limit: hasOwnLimit || limit === undefined ? undefined : Number(limit),
		deployment:
			typeof values.deployment === "string"
				? values.deployment
				: undefined,
	};
}

/** Whether an args validator field is an object: the pagination options are one. */
function isPaginationField(field: unknown): boolean {
	return isRecord(field) && isRecord(field.fieldType) && field.fieldType.type === "object";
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

function convert(spec: ArgumentSpec, raw: unknown): Result<unknown, CliError> {
	if (spec.kind === "choice") {
		const choices = spec.choices ?? [];
		return choices.includes(String(raw))
			? ok(raw)
			: err(usageError(`--${spec.flag} takes one of: ${choices.join(", ")}.`));
	}
	if (spec.kind === "number") {
		const value = Number(raw);
		if (typeof raw === "string" && raw !== "" && Number.isFinite(value))
			return ok(value);
		return err(usageError(`--${spec.flag} takes a number.`));
	}
	if (spec.kind === "json") {
		const parsed = Result.fromThrowable(
			() => JSON.parse(String(raw)) as unknown,
			() => usageError(`--${spec.flag} takes JSON.`)
		)();
		return parsed;
	}
	return ok(raw);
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
	const text =
		spec.kind === "boolean"
			? `Missing --${spec.flag} or --no-${spec.flag}.`
			: `Missing --${spec.flag}.`;
	return usageError(text, "ArgumentMissing");
}

function collectArgs(
	values: Record<string, unknown>,
	specs: readonly ArgumentSpec[]
): Result<Record<string, unknown>, CliError> {
	const args: Record<string, unknown> = {};
	for (const spec of specs) {
		const raw = values[spec.flag];
		if (raw === undefined) {
			if (!spec.optional) return err(missingError(spec));
			continue;
		}
		const converted = convert(spec, raw);
		if (converted.isErr()) return err(converted.error);
		args[spec.name] = converted.value;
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
