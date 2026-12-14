// Turns a name given for an id arg into the id: "Alan" to the person's id, "Quiz night"
// to the event's. Only the tables the server declares (the manifest's `tables`) are looked up;
// every other id is passed on as typed. The lookup is the server's `cli/resolve:resolve`, which answers only with rows
// the caller could already list. Nothing is requested until every name is resolved.
import type { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { err, ok, Result, ResultAsync } from "neverthrow";

import type { HeldItem } from "./approvalMachine.ts";
import { CliError, usageError } from "./cliError.ts";
import { EXIT_FAILED } from "./exitCodes.ts";
import type { ArgumentSpec } from "./flags.ts";
import { type CliCommand, type CliManifest, needsApproval } from "./manifest.ts";
import { cliCommand } from "./names.ts";
import { callFailure } from "./serverError.ts";
import { isRecord } from "./guards.ts";

const RESOLVE_FUNCTION = "cli/resolve:resolve";
const CONVEX_ID_SHAPE = /^[a-z0-9]{32}$/;
const MAX_CANDIDATES = 10;
const HELP_SUFFIX = " --help";
const NOT_FOUND_CODE = "NameNotFound";
const AMBIGUOUS_CODE = "NameAmbiguous";
const ENTITY_KEY_SEPARATOR = ":";

/** What a name or an id is looked up in: the client, the command the call is for, and the manifest. */
type LookupContext = { client: ConvexHttpClient; entry: CliCommand; manifest: CliManifest };

/** A row a name could mean. `exact` is the server's verdict: its label equals the name. */
type Match = { id: string; label: string; exact: boolean; table?: string };

/** True when the value has the shape of a Convex id. Anything else is a name. */
export function looksLikeId(value: string): boolean {
	return CONVEX_ID_SHAPE.test(value);
}

/** The `next:` for a name that matched nothing: the list command of each table the name could be in, that the
 *  manifest has, or the command's own help when none is there. */
function listNext(tables: readonly string[], entry: CliCommand, manifest: CliManifest): string[] {
	const lists = tables.flatMap((table) => {
		const list = manifest.tables[table]?.list;
		return list !== undefined && manifest.commands.some((item) => item.command === list) ? [cliCommand(list)] : [];
	});
	return lists.length > 0 ? lists : [`${cliCommand(entry.command)}${HELP_SUFFIX}`];
}

function notFound(tables: readonly string[], typed: string, entry: CliCommand, manifest: CliManifest): CliError {
	return new CliError(`No ${tables.join(" or ")} named ${typed}.`, EXIT_FAILED, {
		code: NOT_FOUND_CODE,
		next: listNext(tables, entry, manifest),
	});
}

function ambiguous(table: string, typed: string, shown: readonly Match[], entry: CliCommand): CliError {
	const hint = needsApproval(entry) ? "pass the id or the full name" : "pass the id";
	return new CliError(`Several ${table} match ${typed}; ${hint}.`, EXIT_FAILED, {
		code: AMBIGUOUS_CODE,
		next: [`${cliCommand(entry.command)}${HELP_SUFFIX}`],
		candidates: shown.slice(0, MAX_CANDIDATES).map((match) => ({ id: match.id, label: match.label })),
	});
}

/** The id of one name. An exact label match (one of them) wins. Otherwise a lone match
 *  resolves, except for a held command, where only an exact label may. */
function pickMatch(input: {
	tables: readonly string[];
	typed: string;
	matches: readonly Match[];
	entry: CliCommand;
	manifest: CliManifest;
}): Result<string, CliError> {
	const { tables, typed, matches, entry, manifest } = input;
	const [only] = matches;
	if (matches.length === 0) return err(notFound(tables, typed, entry, manifest));
	const exact = matches.filter((match) => match.exact);
	const [onlyExact] = exact;
	if (exact.length === 1 && onlyExact !== undefined) return ok(onlyExact.id);
	if (matches.length === 1 && only !== undefined && !needsApproval(entry)) return ok(only.id);
	return err(ambiguous(tables.join(" or "), typed, exact.length > 0 ? exact : matches, entry));
}

/** The rows a name could mean. With no `table`, the server searches every table an entity key may name, and each
 *  match says its table. */
async function lookup(client: ConvexHttpClient, table: string | undefined, name: string): Promise<Result<Match[], CliError>> {
	const reply = await ResultAsync.fromPromise(
		client.query(makeFunctionReference<"query">(RESOLVE_FUNCTION), table === undefined ? { name } : { table, name }),
		callFailure
	);
	return reply.map((answer) => (answer as { matches: Match[] }).matches);
}

/** The id of one name, through the server's lookup. Stops at the first name that is not one match. */
async function resolveName(
	input: LookupContext,
	spec: ArgumentSpec,
	value: string
): Promise<Result<string, CliError>> {
	const table = spec.table ?? "";
	const matches = await lookup(input.client, table, value);
	if (matches.isErr()) return err(matches.error);
	return pickMatch({ tables: [table], typed: value, matches: matches.value, entry: input.entry, manifest: input.manifest });
}

/** A list's names replaced by ids, in order. Stops at the first name that is not one match. */
async function resolveList(
	input: LookupContext,
	spec: ArgumentSpec,
	values: readonly unknown[]
): Promise<Result<unknown[], CliError>> {
	const resolved: unknown[] = [];
	for (const value of values) {
		const id = typeof value === "string" && !looksLikeId(value) ? await resolveName(input, spec, value) : ok(value);
		if (id.isErr()) return err(id.error);
		resolved.push(id.value);
	}
	return ok(resolved);
}

/** The tables a key may name that the server can look names up in: a name is looked up only where the server lists it. */
function lookableOf(spec: ArgumentSpec, manifest: CliManifest): string[] {
	return (spec.entityKey ?? []).filter((table) => Object.hasOwn(manifest.tables, table));
}

/**
 * A bare name for an entity key (`--entity Fix the door`): looked up in each table the key may name, so one exact
 * match, or one lone match, gives `table:id`. Several matches are named by their `table:id` keys.
 */
async function resolveBareName(
	input: LookupContext,
	spec: ArgumentSpec,
	lookable: readonly string[],
	typed: string
): Promise<Result<string, CliError>> {
	if (looksLikeId(typed) || lookable.length === 0)
		return err(usageError(`--${spec.flag} takes <table>:<name or id>, and a name for: ${lookable.join(", ")}.`));
	const searched = await lookup(input.client, undefined, typed);
	if (searched.isErr()) return err(searched.error);
	// Only the tables this flag's key may name count; each match is keyed by its table.
	const found: Match[] = searched.value
		.filter((match) => match.table !== undefined && lookable.includes(match.table))
		.map((match) => ({ ...match, id: `${match.table}${ENTITY_KEY_SEPARATOR}${match.id}` }));
	return pickMatch({ tables: lookable, typed, matches: found, entry: input.entry, manifest: input.manifest });
}

/**
 * A `<table>:<name or id>` key with its name replaced by the id. The table's name lookup is the one an id arg
 * uses. An id is passed on as typed; a key with no table, or a table with no lookup, is refused by name.
 */
async function resolveEntityKey(
	input: LookupContext,
	spec: ArgumentSpec,
	value: string
): Promise<Result<string, CliError>> {
	const split = value.indexOf(ENTITY_KEY_SEPARATOR);
	const lookable = lookableOf(spec, input.manifest);
	if (split <= 0) return resolveBareName(input, spec, lookable, value);
	const table = value.slice(0, split);
	const named = value.slice(split + ENTITY_KEY_SEPARATOR.length);
	const keyTables = spec.entityKey ?? [];
	if (named === "" || !keyTables.includes(table))
		return err(usageError(`--${spec.flag} takes <table>:<name or id>, and a name for: ${lookable.join(", ")}.`));
	if (looksLikeId(named)) return ok(value);
	if (!lookable.includes(table)) return err(usageError(`--${spec.flag} takes an id for ${table}: ${table}:<id>.`));
	const id = await resolveName(input, { ...spec, table }, named);
	return id.map((resolved) => `${table}${ENTITY_KEY_SEPARATOR}${resolved}`);
}

/** One arg's value with its names replaced by ids: an id, each id of a list, or the ids inside a union member. */
async function resolveValue(
	input: LookupContext,
	spec: ArgumentSpec,
	value: unknown
): Promise<Result<unknown, CliError>> {
	if (spec.kind === "group" && isRecord(value)) return resolveGroup(input, spec, value);
	if (spec.entityKey !== undefined && typeof value === "string") return resolveEntityKey(input, spec, value);
	if (spec.resolvable !== true || spec.table === undefined) return ok(value);
	return resolveIdValue(input, spec, value);
}

/** An id, or a list of ids, with the names given for it replaced by ids. */
async function resolveIdValue(
	input: LookupContext,
	spec: ArgumentSpec,
	value: unknown
): Promise<Result<unknown, CliError>> {
	if (spec.kind === "id" && typeof value === "string" && !looksLikeId(value)) return resolveName(input, spec, value);
	if (spec.kind === "list" && spec.item === "id" && Array.isArray(value)) return resolveList(input, spec, value);
	return ok(value);
}

/** A union member's id args: the member's own fields, each resolved as its own arg. */
async function resolveGroup(
	input: LookupContext,
	group: ArgumentSpec,
	value: Record<string, unknown>
): Promise<Result<unknown, CliError>> {
	const object = { ...value };
	const fields = (group.members ?? []).flatMap((member) => member.fields);
	for (const field of fields) {
		const resolved = await resolveValue(input, field, object[field.name]);
		if (resolved.isErr()) return err(resolved.error);
		if (resolved.value !== undefined) object[field.name] = resolved.value;
	}
	return ok(object);
}

/**
 * The calls with each name-given id arg replaced by its id. Stops at the first name that
 * is not one match, so no call is requested with a guessed id.
 */
export async function resolveItems(
	input: LookupContext & { specs: readonly ArgumentSpec[] },
	items: readonly HeldItem[]
): Promise<Result<HeldItem[], CliError>> {
	const resolved: HeldItem[] = [];
	for (const item of items) {
		const args = { ...item.args };
		for (const spec of input.specs) {
			const value = await resolveValue(input, spec, args[spec.name]);
			if (value.isErr()) return err(value.error);
			if (value.value !== undefined) args[spec.name] = value.value;
		}
		resolved.push({ ...item, args });
	}
	return ok(resolved);
}
