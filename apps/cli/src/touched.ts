// What a write touched: the record a call changed, named as `task: Check the fire extinguishers`.
// The server declares each write's verb (`done`) and where its record id comes from (`target`: the
// result, the name of an id arg, or `none`). Nothing here guesses a verb or a target from the command's
// words. touchingCall is the one pipeline every write runs through (a router call, or a call an approval
// runs), so both name what they touched the same way.
import type { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { type Result, ResultAsync } from "neverthrow";

import type { CliError } from "./cliError.ts";
import { argumentSpecs, type ArgumentSpec, tableOfArgument } from "./flags.ts";
import { isRecord } from "./guards.ts";
import type { CliCommand, CliManifest, TableInfo } from "./manifest.ts";
import { idTextOf, printable, SUCCESS_MARK } from "./present.ts";
import { callFailure } from "./serverError.ts";

const LABELS_FUNCTION = "cli/resolve:labels";
/** The `target` a write declares when the record it touched is the id its result returns. */
const RESULT_TARGET = "result";
/** The `target` a write declares when it touches no record. */
const NO_TARGET = "none";

/** The record a mutation touched: its entity noun, its label and its id, and the past tense of the verb that changed it. */
export type Touched = { entity: string; verb?: string; label?: string; id?: string };

/** A write's record as the server declares it: its verb, the noun its record is called, the table its
 *  label comes from, and where its id comes from (`RESULT_TARGET`, or the name of its id arg). */
type TouchPlan = { verb: string; entity: string; table: string | undefined; from: string };

/** The table whose noun is `noun`, from the server's declared tables. Undefined when no table has it. */
function tableNamed(tables: Record<string, TableInfo>, noun: string): string | undefined {
	return Object.keys(tables).find((table) => tables[table]?.noun === noun);
}

/** The plan of a write, from its declared `done` and `target`. Undefined for a read, a write with no declared
 *  verb or target, or a write that touches no record. */
function touchPlanOf(manifest: CliManifest, entry: CliCommand, specs: readonly ArgumentSpec[]): TouchPlan | undefined {
	if (entry.kind === "query" || entry.done === undefined || entry.target === undefined || entry.target === NO_TARGET)
		return undefined;
	if (entry.target === RESULT_TARGET)
		return { verb: entry.done, entity: entry.entity, table: tableNamed(manifest.tables, entry.entity), from: RESULT_TARGET };
	const table = tableOfArgument(specs, entry.target);
	const info = table === undefined ? undefined : manifest.tables[table];
	return { verb: entry.done, entity: info?.noun ?? entry.entity, table, from: entry.target };
}

/** The table a label may come from: one the server says it can label. Undefined for any other table. */
function labelTable(manifest: CliManifest, table: string | undefined): string | undefined {
	return table !== undefined && Object.hasOwn(manifest.tables, table) ? table : undefined;
}

/** The label the server gives an id of `table`. Undefined when the lookup fails or no row has the id. */
async function labelOfId(client: ConvexHttpClient, table: string, id: string): Promise<string | undefined> {
	const reply = await ResultAsync.fromPromise(
		client.query(makeFunctionReference<"query">(LABELS_FUNCTION), { table, ids: [id] }),
		callFailure
	);
	if (reply.isErr()) return undefined;
	const rows: unknown = isRecord(reply.value) ? reply.value.labels : undefined;
	if (!Array.isArray(rows)) return undefined;
	for (const row of rows as unknown[]) if (isRecord(row) && row.id === id && typeof row.label === "string") return row.label;
	return undefined;
}

/** The id a result carries: the id string itself, or a record's `_id`. */
function idOf(result: unknown): string | undefined {
	if (typeof result === "string") return result;
	return isRecord(result) ? idTextOf(result) : undefined;
}

/** The one line a write reads, shared by results and held calls: `created task: Check the fire extinguishers (k57…)`. */
export function touchedText(touched: Touched): string {
	const { verb, entity, label, id } = touched;
	const named = label !== undefined && id !== undefined ? `${label} (${id})` : (label ?? id ?? "");
	const noun = verb === undefined ? entity : `${verb} ${entity}`;
	return printable(`${noun}: ${named}`);
}

/** The success line of a touched record: a check mark, then the record's line. */
export function touchedLine(touched: Touched): string {
	return `${SUCCESS_MARK} ${touchedText(touched)}`;
}

/** A call's reply, and the record it touched: undefined for a read, or when the call names no record. */
type TouchingReply = { reply: Result<unknown, CliError>; touched: Touched | undefined };

/**
 * Runs one call and names what it touched, from the write's declared plan. The label is read after a
 * successful call, so a rename shows the new name. A write whose target is an id arg also reads the label
 * before the call, for a record the call removed: it has no label afterwards, so it reads as it was. A write
 * whose target is its result reads its label once, after the call. Labels come only from a table the server
 * can label. A failed call names nothing; a read touches nothing.
 */
export async function touchingCall(input: {
	client: ConvexHttpClient;
	manifest: CliManifest;
	entry: CliCommand;
	args: Record<string, unknown>;
	run: () => Promise<unknown>;
}): Promise<TouchingReply> {
	const { client, manifest, entry, args, run } = input;
	const specs = argumentSpecs(entry.args, manifest).unwrapOr([]);
	const plan = touchPlanOf(manifest, entry, specs);
	function callFail(cause: unknown): CliError {
		return callFailure(cause, specs);
	}
	async function runReply(): Promise<Result<unknown, CliError>> {
		return ResultAsync.fromPromise(run(), callFail);
	}
	if (plan === undefined) return { reply: await runReply(), touched: undefined };
	const table = labelTable(manifest, plan.table);
	if (plan.from === RESULT_TARGET) return touchingResult(client, plan, table, await runReply());
	return touchingArgument({ client, plan, table, argumentValue: args[plan.from], runReply });
}

/** A write whose record is the id one of its args names: its label is read before the call (for a record the call
 *  removes) and after it (for a rename). Undefined when the arg is not an id string: the call names no record. */
async function touchingArgument(input: {
	client: ConvexHttpClient;
	plan: TouchPlan;
	table: string | undefined;
	argumentValue: unknown;
	runReply: () => Promise<Result<unknown, CliError>>;
}): Promise<TouchingReply> {
	const { client, plan, table, argumentValue, runReply } = input;
	const id = typeof argumentValue === "string" ? argumentValue : undefined;
	const before = id !== undefined && table !== undefined ? await labelOfId(client, table, id) : undefined;
	const outcome = await runReply();
	if (outcome.isErr() || id === undefined) return { reply: outcome, touched: undefined };
	const label = (table === undefined ? undefined : await labelOfId(client, table, id)) ?? before;
	return { reply: outcome, touched: { verb: plan.verb, entity: plan.entity, id, ...(label === undefined ? {} : { label }) } };
}

/** A write whose record id is the one its result returns: named once its call succeeded, with one label read after it. */
async function touchingResult(
	client: ConvexHttpClient,
	plan: TouchPlan,
	table: string | undefined,
	reply: Result<unknown, CliError>
): Promise<TouchingReply> {
	if (reply.isErr()) return { reply, touched: undefined };
	const id = idOf(reply.value);
	if (id === undefined) return { reply, touched: undefined };
	const label = table === undefined ? undefined : await labelOfId(client, table, id);
	return { reply, touched: { verb: plan.verb, entity: plan.entity, id, ...(label === undefined ? {} : { label }) } };
}
