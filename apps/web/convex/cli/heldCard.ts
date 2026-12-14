// The card a held CLI call shows: the record values it changes, what those records held before,
// and the fields a batch section shows. The request stores it per approval item (as JSON, see
// `cardJsonOf`), and the approve page reads it back. A card reads only the fields the call names,
// so a record's other fields (auth and door data on a person) never reach an approval row.
import {
	convexToJson,
	jsonToConvex,
	type JSONValue,
	type Value,
} from "convex/values";

import type { TableNames } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import {
	APPROVAL_ID_ARG,
	canonicalArgsJson,
	RESULT_TARGET,
} from "../lib/cliSpec.ts";

import { referenceOf } from "./argumentLines.ts";
import type { ApprovalCommand } from "./commandRegistry.ts";

export type Reader = Pick<QueryCtx, "db">;

/** One record a held call shows: the card field values, what the record held, and the fields a batch section shows. Keys are the record's field names (schema names). */
export type HeldCardRecord = {
	values: Record<string, Value>;
	before: Record<string, Value>;
	fields: readonly string[];
	/** Each id string the record's values and before hold, mapped to its display name (the id itself when its document is gone). */
	names: Record<string, string>;
};
/** A record before its names are resolved. */
type RecordBody = Omit<HeldCardRecord, "names">;
/** What the request stores per item. `isCreate`: a single approval shows every field. */
export type HeldCard = { isCreate: boolean; records: HeldCardRecord[] };
/** What the page returns per item: `fields` resolved to "all" for a single create. */
export type PageCardRecord = Omit<HeldCardRecord, "fields"> & {
	fields: "all" | readonly string[];
};

/** A state change the call makes to one record, computed from what it holds. */
export type CardChange = {
	field: string;
	before: Value;
	after: Value;
	/** The table the field's id names, so its name can be shown. Omit for a field that holds no id. */
	table?: TableNames;
};

/** Per held command: how its card data is read. Every key is optional; `{}` uses the defaults. */
export type HeldCardSpec = {
	/** A delete: the record fields its section shows (read from the record at request time). */
	summary?: readonly string[];
	/** The table each summary field that holds an id names, so the section can show its name. */
	summaryTables?: Readonly<Partial<Record<string, TableNames>>>;
	/** A state change: the fields the call changes, computed from the record and the args. The reader
	 *  lets it read what the backend's own rules read, such as a person's facts. */
	change?: (
		context: Reader,
		record: Record<string, Value>,
		args: Record<string, Value>
	) => Promise<CardChange[]>;
};
export type HeldCardSpecs = Readonly<Record<string, HeldCardSpec>>;

/** The args a card is built from: the approval id is the call's own argument, never part of the card. */
function approvedArgsOf(args: Record<string, unknown>): Record<string, Value> {
	return Object.fromEntries(
		Object.entries(args).filter(([key]) => key !== APPROVAL_ID_ARG)
	) as Record<string, Value>;
}

/** The table each id arg (scalar or list) of a command names, by arg name. */
function idTablesOf(entry: ApprovalCommand): Record<string, TableNames> {
	return { ...entry.idListArgs, ...entry.idArgs };
}

/** The id strings a record's values and before hold under id-named keys, each with its table. */
function idReferencesOf(
	bag: Record<string, Value>,
	tables: Readonly<Partial<Record<string, TableNames>>>
): [string, TableNames][] {
	return Object.entries(bag).flatMap(([key, value]) => {
		const table = tables[key];
		if (table === undefined) return [];
		const ids = Array.isArray(value) ? value : [value];
		return ids.flatMap((id): [string, TableNames][] =>
			typeof id === "string" ? [[id, table]] : []
		);
	});
}

/** Each id string a record holds under an id-named key, mapped to its display name. A key the tables
 *  do not name holds no id to show. Each id is resolved once. */
async function withNames(
	context: Reader,
	body: RecordBody,
	tables: Readonly<Partial<Record<string, TableNames>>>
): Promise<HeldCardRecord> {
	const names: Record<string, string> = {};
	const references = [
		...idReferencesOf(body.values, tables),
		...idReferencesOf(body.before, tables),
	];
	for (const [id, table] of references)
		if (!Object.hasOwn(names, id)) {
			const reference = await referenceOf(context, table, id);
			names[id] = reference.name;
		}
	return { ...body, names };
}

/** A single create: the args the call passed, the declared defaults it did not pass, and the fields
 *  the card names (every passed arg but the row label, which the card's title already shows). */
async function createCardOf(
	context: Reader,
	entry: ApprovalCommand,
	args: Record<string, unknown>
): Promise<HeldCard> {
	const passed = approvedArgsOf(args);
	const defaults = Object.fromEntries(
		Object.entries(entry.spec.defaults ?? {})
			.filter(([key]) => !Object.hasOwn(passed, key))
			.map(([key, value]) => [key, value as Value])
	);
	const fields = Object.keys(passed).filter((key) => key !== entry.rowLabel);
	const record = await withNames(
		context,
		{ values: { ...passed, ...defaults }, before: {}, fields },
		idTablesOf(entry)
	);
	return { isCreate: true, records: [record] };
}

/** The record an id names, read now. A malformed or missing id reads as no document. */
async function docOf(
	context: Reader,
	table: TableNames,
	value: string
): Promise<Record<string, Value> | null> {
	const id = context.db.normalizeId(table, value);
	if (id === null) return null;
	return (await context.db.get(id)) as Record<string, Value> | null;
}

/** A delete's record: the summary fields that exist on the document, read now. */
function summaryRecordOf(
	doc: Record<string, Value>,
	summary: readonly string[]
): RecordBody {
	const values = Object.fromEntries(
		summary
			.filter((field) => Object.hasOwn(doc, field))
			.map((field) => [field, doc[field]])
	);
	return { values, before: {}, fields: summary };
}

/** A state change's record: each change's after value, and the before value it reads from the record. */
function changeRecordOf(changes: CardChange[]): RecordBody {
	return {
		values: Object.fromEntries(
			changes.map((item) => [item.field, item.after])
		),
		before: Object.fromEntries(
			changes.map((item) => [item.field, item.before])
		),
		fields: changes.map((item) => item.field),
	};
}

/** The table each changed field names, for the fields that hold an id. */
function changeTablesOf(changes: CardChange[]): Record<string, TableNames> {
	return Object.fromEntries(
		changes.flatMap((item) =>
			item.table === undefined ? [] : [[item.field, item.table]]
		)
	);
}

/** Whether two stored values are the same, compared as their canonical JSON. */
function sameValue(left: Value, right: Value): boolean {
	return (
		canonicalArgsJson({ value: left }) ===
		canonicalArgsJson({ value: right })
	);
}

/** An update's record: each passed arg is a value, and before holds the document's value for each arg
 *  that differs from it. Only the passed args are read from the document. */
function updateRecordOf(
	doc: Record<string, Value>,
	changed: Record<string, Value>
): RecordBody {
	const before: Record<string, Value> = {};
	for (const [key, value] of Object.entries(changed))
		if (Object.hasOwn(doc, key) && !sameValue(doc[key], value))
			before[key] = doc[key];
	return { values: changed, before, fields: Object.keys(changed) };
}

/** One by-id call: its command, the table its target id names, its approved args, and its spec. */
type ByIdCall = {
	entry: ApprovalCommand;
	table: TableNames;
	args: Record<string, Value>;
	spec: HeldCardSpec;
};

/** The record a by-id call holds for one id: the summary of a delete, the changes of a state change,
 *  or the args of an update. A missing document (or a malformed id) reads as an empty record. */
async function recordOf(
	context: Reader,
	call: ByIdCall,
	value: string
): Promise<HeldCardRecord> {
	const doc = await docOf(context, call.table, value);
	if (doc === null) return { values: {}, before: {}, fields: [], names: {} };
	if (call.spec.summary !== undefined)
		return withNames(context, summaryRecordOf(doc, call.spec.summary), {
			...idTablesOf(call.entry),
			...call.spec.summaryTables,
		});
	if (call.spec.change !== undefined) {
		const changes = await call.spec.change(context, doc, call.args);
		return withNames(context, changeRecordOf(changes), {
			...idTablesOf(call.entry),
			...changeTablesOf(changes),
		});
	}
	const changed = Object.fromEntries(
		Object.entries(call.args).filter(
			([key]) => key !== call.entry.spec.target
		)
	);
	return withNames(
		context,
		updateRecordOf(doc, changed),
		idTablesOf(call.entry)
	);
}

/** The card of one held call: a create's values, or one record per id a by-id call names, read as the
 *  spec says. Only the fields the call names (or the spec names) are read from each document. */
export async function heldCardOf(
	context: Reader,
	entry: ApprovalCommand,
	args: Record<string, unknown>,
	spec: HeldCardSpec
): Promise<HeldCard> {
	const { target } = entry.spec;
	if (target === RESULT_TARGET) return createCardOf(context, entry, args);
	const approved = approvedArgsOf(args);
	const scalarTable = entry.idArgs?.[target];
	if (scalarTable !== undefined) {
		const value = args[target];
		if (typeof value !== "string") return { isCreate: false, records: [] };
		const record = await recordOf(
			context,
			{ entry, table: scalarTable, args: approved, spec },
			value
		);
		return { isCreate: false, records: [record] };
	}
	const listTable = entry.idListArgs?.[target];
	if (listTable === undefined) return { isCreate: false, records: [] };
	const ids = Array.isArray(args[target]) ? args[target] : [];
	const call: ByIdCall = { entry, table: listTable, args: approved, spec };
	const records: HeldCardRecord[] = [];
	for (const id of ids)
		if (typeof id === "string")
			records.push(await recordOf(context, call, id));
	return { isCreate: false, records };
}

/** The page's records of a card: `fields` is "all" for a single create, else the stored fields. */
export function pageRecordsOf(
	card: HeldCard,
	itemCount: number
): PageCardRecord[] {
	return card.records.map((record) => ({
		values: record.values,
		before: record.before,
		names: record.names,
		fields: card.isCreate && itemCount === 1 ? "all" : record.fields,
	}));
}

/** The card as the JSON a row stores. */
export function cardJsonOf(card: HeldCard): string {
	return JSON.stringify(convexToJson(card as unknown as Value));
}

/** The card a row stored, read back from its JSON. */
export function cardOfJson(json: string): HeldCard {
	return jsonToConvex(JSON.parse(json) as JSONValue) as unknown as HeldCard;
}
