// Turns a name given for an id arg into the id: "Alan" to the person's id, "Quiz night"
// to the event's. Only the five name tables are looked up; every other id is passed on
// as typed. The lookup is the server's `cli/resolve:resolve`, which answers only with rows
// the caller could already list. Nothing is requested until every name is resolved.
import type { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { err, ok, Result, ResultAsync } from "neverthrow";

import type { HeldItem } from "./approvalMachine.ts";
import { CliError } from "./cliError.ts";
import { EXIT_FAILED } from "./exitCodes.ts";
import type { ArgumentSpec } from "./flags.ts";
import { type CliCommand, type CliManifest, needsApproval } from "./manifest.ts";
import { cliCommand } from "./names.ts";
import { callFailure } from "./serverError.ts";

const RESOLVE_FUNCTION = "cli/resolve:resolve";
const CONVEX_ID_SHAPE = /^[a-z0-9]{32}$/;
const MAX_CANDIDATES = 10;
const HELP_SUFFIX = " --help";
const NOT_FOUND_CODE = "NameNotFound";
const AMBIGUOUS_CODE = "NameAmbiguous";

/** A row a name could mean. `exact` is the server's verdict: its label equals the name. */
type Match = { id: string; label: string; exact: boolean };

/** True when the value has the shape of a Convex id. Anything else is a name. */
export function looksLikeId(value: string): boolean {
	return CONVEX_ID_SHAPE.test(value);
}

/** The `next:` for a name that matched nothing: the table's list commands that the
 *  manifest has, or the command's own help when none is there. */
function listNext(table: string, entry: CliCommand, manifest: CliManifest): string[] {
	const present = (manifest.listCommands[table] ?? []).filter((id) => manifest.commands.some((item) => item.command === id));
	return present.length > 0
		? present.map((id) => cliCommand(id))
		: [`${cliCommand(entry.command)}${HELP_SUFFIX}`];
}

function notFound(table: string, typed: string, entry: CliCommand, manifest: CliManifest): CliError {
	return new CliError(`No ${table} named ${typed}.`, EXIT_FAILED, {
		code: NOT_FOUND_CODE,
		next: listNext(table, entry, manifest),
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
	table: string;
	typed: string;
	matches: readonly Match[];
	entry: CliCommand;
	manifest: CliManifest;
}): Result<string, CliError> {
	const { table, typed, matches, entry, manifest } = input;
	const [only] = matches;
	if (matches.length === 0) return err(notFound(table, typed, entry, manifest));
	const exact = matches.filter((match) => match.exact);
	const [onlyExact] = exact;
	if (exact.length === 1 && onlyExact !== undefined) return ok(onlyExact.id);
	if (matches.length === 1 && only !== undefined && !needsApproval(entry)) return ok(only.id);
	return err(ambiguous(table, typed, exact.length > 0 ? exact : matches, entry));
}

async function lookup(client: ConvexHttpClient, table: string, name: string): Promise<Result<Match[], CliError>> {
	const reply = await ResultAsync.fromPromise(
		client.query(makeFunctionReference<"query">(RESOLVE_FUNCTION), { table, name }),
		callFailure
	);
	return reply.map((answer) => (answer as { matches: Match[] }).matches);
}

/**
 * The calls with each name-given id arg replaced by its id. Stops at the first name that
 * is not one match, so no call is requested with a guessed id.
 */
export async function resolveItems(
	input: { client: ConvexHttpClient; entry: CliCommand; manifest: CliManifest; specs: readonly ArgumentSpec[] },
	items: readonly HeldItem[]
): Promise<Result<HeldItem[], CliError>> {
	const resolved: HeldItem[] = [];
	for (const item of items) {
		const args = { ...item.args };
		for (const spec of input.specs) {
			const value = args[spec.name];
			if (spec.kind !== "id" || spec.resolvable !== true || spec.table === undefined || typeof value !== "string" || looksLikeId(value))
				continue;
			const matches = await lookup(input.client, spec.table, value);
			if (matches.isErr()) return err(matches.error);
			const id = pickMatch({
				table: spec.table,
				typed: value,
				matches: matches.value,
				entry: input.entry,
				manifest: input.manifest,
			});
			if (id.isErr()) return err(id.error);
			args[spec.name] = id.value;
		}
		resolved.push({ ...item, args });
	}
	return ok(resolved);
}
