// The lines a held call shows. One builder serves the CLI's request reply and the approve page, so
// the approver and the agent read the same call. It runs at request time: the lines are stored on
// the approval item, with the values the records held then (an update's `before`).
import { convexToJson, type Value } from "convex/values";

import type { TableNames } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { type ArgumentLine, type LineKind } from "../lib/argumentLine.ts";
import {
	APPROVAL_ID_ARG,
	effectLabelOf,
	effectSentenceOf,
} from "../lib/cliSpec.ts";
import { FIELD_LABELS } from "../lib/fieldLabels.ts";
import { FIELD_PRESENTATION } from "../lib/fieldPresentation.ts";
import { displayName, labelOf } from "../lib/names.ts";
import { formatZoned, LOCALE, SITE_TIMEZONE } from "../lib/time.ts";

import type { ApprovalCommand } from "./commandRegistry.ts";
import { elementOf, type FieldType, scalarIdTableOf } from "./manifestBuild.ts";
import { RESOLVE_TABLE_INFO, type ResolveTable } from "./resolveTables.ts";

type Reader = Pick<QueryCtx, "db">;

/** A referenced record as a line shows it: its name. */
export type Reference = { name: string };

/** Each id arg's referenced records, resolved once per request. */
export type References = Map<string, Reference[]>;

/** The display of one arg's value. A person value carries each person's name, for the Avatar. */
type Shown = { kind: LineKind; value: string; people?: string[] };

/** One held call's lines, and what approving it does: a sentence for a single approval, a label for its batch section. */
export type HeldLines = {
	effect: string;
	effectLabel: string;
	lines: ArgumentLine[];
};

const LONG_VALUE_CHARS = 200;
const LIST_SEPARATOR = ", ";
const NONE_TEXT = "None";
const BARE_ID_LABEL = "id";
const BARE_IDS_LABEL = "ids";
const ID_SUFFIX = /(Ids|Id)$/;
const CAMEL_BOUNDARY = /([a-z0-9])([A-Z])/g;
const PERSON_TABLE = "people";
const DATE_PARTS = { day: "numeric", month: "short", year: "numeric" } as const;
const TIME_PARTS = { hour: "2-digit", minute: "2-digit" } as const;

/** The record an id names, as a reference. A malformed or deleted id reads as the id itself. */
export async function referenceOf(
	context: Reader,
	table: TableNames,
	value: string
): Promise<Reference> {
	const id = context.db.normalizeId(table, value);
	const doc = id === null ? null : await context.db.get(id);
	if (doc === null) return { name: value };
	if ("firstName" in doc && "lastName" in doc)
		return { name: displayName(doc) };
	// A perk reads as its partner and title, as the request sheet names it.
	if (table === "perks" && "partner" in doc && "title" in doc)
		return { name: `${doc.partner} · ${doc.title}` };
	return { name: labelOf(doc, value) };
}

/** The references of one call's id args (scalar and list), resolved once. */
export async function referencesOf(
	context: Reader,
	entry: ApprovalCommand,
	args: Record<string, unknown>
): Promise<References> {
	const references: References = new Map();
	const idArgs = Object.entries(entry.idArgs ?? {});
	const idListArgs = Object.entries(entry.idListArgs ?? {});
	for (const [key, table] of idArgs) {
		const value = args[key];
		if (typeof value === "string")
			references.set(key, [await referenceOf(context, table, value)]);
	}
	for (const [key, table] of idListArgs) {
		const value = args[key];
		if (!Array.isArray(value)) continue;
		const list: Reference[] = [];
		for (const element of value)
			if (typeof element === "string")
				list.push(await referenceOf(context, table, element));
		references.set(key, list);
	}
	return references;
}

/** The record the call's target arg names, read now, or null (a create names none). An update's `before` reads it. */
async function currentRecordOf(
	context: Reader,
	entry: ApprovalCommand,
	args: Record<string, unknown>
): Promise<Record<string, unknown> | null> {
	const { target } = entry.spec;
	const table = entry.idArgs?.[target];
	const value = args[target];
	if (table === undefined || typeof value !== "string") return null;
	const id = context.db.normalizeId(table, value);
	return id === null ? null : await context.db.get(id);
}

function timeText(value: number): string {
	return new Intl.DateTimeFormat(LOCALE, {
		...DATE_PARTS,
		...TIME_PARTS,
		timeZone: SITE_TIMEZONE,
	}).format(new Date(value));
}

function dateText(value: number): string {
	return new Intl.DateTimeFormat(LOCALE, {
		...DATE_PARTS,
		timeZone: "UTC",
	}).format(new Date(value));
}

/** A value as plain text: strings as they are, scalars via String, objects and arrays as compact JSON. */
function plainText(value: unknown): string {
	if (typeof value === "string") return value;
	if (value === null || typeof value !== "object") return String(value);
	return JSON.stringify(convexToJson(value as Value));
}

/** The enum labels of an arg's literal union, by value. Undefined for an arg that is not a literal union. */
function enumLabelsOf(
	fieldType: FieldType | undefined
): Map<string, string> | undefined {
	const element = elementOf(fieldType);
	if (element?.type !== "union") return undefined;
	const literals = (element.value as FieldType[]).filter(
		(member) => member.type === "literal"
	);
	if (literals.length === 0) return undefined;
	return new Map(
		literals.map((member) => [String(member.value), String(member.label)])
	);
}

/** The kind a plain arg reads as: from the field map, with an enum only when the arg has labels. */
function kindOfArgument(
	key: string,
	labels: Map<string, string> | undefined
): LineKind {
	const kind = Object.hasOwn(FIELD_PRESENTATION, key)
		? FIELD_PRESENTATION[key]
		: undefined;
	if (kind === "time" || kind === "date" || kind === "zoned") return kind;
	if (kind === "enum" && labels !== undefined) return "enum";
	return "text";
}

/** An enum value, or a list of them, as its labels. */
function enumText(
	value: unknown,
	labels: Map<string, string> | undefined
): string {
	const values = Array.isArray(value) ? value : [value];
	return values
		.map((item) => labels?.get(String(item)) ?? String(item))
		.join(LIST_SEPARATOR);
}

/** A plain value's display text in its kind. Null reads as None. */
function textOf(
	kind: LineKind,
	value: unknown,
	labels: Map<string, string> | undefined
): string {
	if (value === null || value === undefined) return NONE_TEXT;
	if (kind === "enum") return enumText(value, labels);
	if (kind === "zoned" && typeof value === "string")
		return formatZoned(value);
	if (typeof value === "number" && kind === "time") return timeText(value);
	if (typeof value === "number" && kind === "date") return dateText(value);
	return plainText(value);
}

/** A camelCase name as a sentence-case label: `assetTag` reads "Asset tag". */
function sentenceCaseOf(name: string): string {
	// oxlint-disable-next-line eslint/no-restricted-properties -- a label is data text the approver reads, not styled UI
	const words = name.replaceAll(CAMEL_BOUNDARY, "$1 $2").toLowerCase();
	// oxlint-disable-next-line eslint/no-restricted-properties -- a label's first letter is data text the approver reads, not styled UI
	return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

/** A field's label: the shared label map's, else its sentence-cased stem (`personId` reads "Person"). */
export function fieldLabelOf(key: string): string {
	const labels: Readonly<Record<string, string | undefined>> = FIELD_LABELS;
	return labels[key] ?? sentenceCaseOf(key.replace(ID_SUFFIX, ""));
}

/** The label a line reads with. The target arg reads as its table's noun (or the entity for a table
 *  the lookup does not know); a bare `id` or `ids` reads as the entity; any other arg as its field label. */
function labelOfKey(entry: ApprovalCommand, key: string): string {
	if (key === entry.spec.target) {
		const table = entry.idArgs?.[key] ?? entry.idListArgs?.[key];
		return table !== undefined && Object.hasOwn(RESOLVE_TABLE_INFO, table)
			? RESOLVE_TABLE_INFO[table as ResolveTable].noun
			: entry.spec.entity;
	}
	const stem = key.replace(ID_SUFFIX, "");
	return stem === BARE_ID_LABEL || key === BARE_IDS_LABEL
		? entry.spec.entity
		: fieldLabelOf(key);
}

/** The display of an id arg: the names it resolved to, or None (or the table's empty text) when it has none. */
function idShownOf(
	references: References,
	key: string,
	table: TableNames
): Shown {
	const isPerson = table === PERSON_TABLE;
	const kind: LineKind = isPerson ? "person" : "id";
	const list = references.get(key);
	if (list === undefined) return { kind, value: noneOf(table) };
	if (list.length === 0) return { kind, value: NONE_TEXT };
	const names = list.map((reference) => reference.name);
	return {
		kind,
		value: names.join(LIST_SEPARATOR),
		...(isPerson && { people: names }),
	};
}

/** The kind, display text and people of one arg's value. An id arg shows the names it resolved to. */
function shownOf(
	entry: ApprovalCommand,
	references: References,
	key: string,
	value: unknown
): Shown {
	const table = entry.idArgs?.[key] ?? entry.idListArgs?.[key];
	if (table !== undefined) return idShownOf(references, key, table);
	const labels = enumLabelsOf(entry.fields[key]);
	const kind = kindOfArgument(key, labels);
	return { kind, value: textOf(kind, value, labels) };
}

function noneOf(table: TableNames): string {
	return Object.hasOwn(RESOLVE_TABLE_INFO, table)
		? RESOLVE_TABLE_INFO[table as ResolveTable].none
		: NONE_TEXT;
}

/** The before text of an update's arg: the record's value for that arg, read now. Undefined when there is none. */
function beforeOf(
	entry: ApprovalCommand,
	key: string,
	current: Record<string, unknown> | null
): string | undefined {
	if (
		current === null ||
		!Object.hasOwn(current, key) ||
		entry.idArgs?.[key] !== undefined ||
		entry.idListArgs?.[key] !== undefined
	)
		return undefined;
	const labels = enumLabelsOf(entry.fields[key]);
	return textOf(kindOfArgument(key, labels), current[key], labels);
}

/** One arg's line, not a default and with no before value. */
function lineOf(
	entry: ApprovalCommand,
	references: References,
	key: string,
	value: unknown
): ArgumentLine {
	const shown = shownOf(entry, references, key, value);
	return {
		key,
		label: labelOfKey(entry, key),
		kind: shown.kind,
		value: shown.value,
		...(shown.people !== undefined && { people: shown.people }),
		isDefault: false,
		isLong:
			shown.value.length > LONG_VALUE_CHARS || shown.value.includes("\n"),
	};
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The field type of one named field of an object type, looking through the members of a union. */
function childType(
	fieldType: FieldType | undefined,
	name: string
): FieldType | undefined {
	if (fieldType?.type === "object") {
		const fields = fieldType.value as Record<
			string,
			{ fieldType?: FieldType }
		>;
		return Object.hasOwn(fields, name)
			? fields[name]?.fieldType
			: undefined;
	}
	if (fieldType?.type === "union")
		for (const member of fieldType.value as FieldType[]) {
			const found = childType(member, name);
			if (found !== undefined) return found;
		}
	return undefined;
}

/** A line of a nested leaf: its path, its label, and what it reads as. */
type LeafParts = {
	key: string;
	label: string;
	kind: LineKind;
	value: string;
	people?: string[] | undefined;
};

function lineFor(parts: LeafParts): ArgumentLine {
	return {
		key: parts.key,
		label: parts.label,
		kind: parts.kind,
		value: parts.value,
		...(parts.people !== undefined && { people: parts.people }),
		isDefault: false,
		isLong:
			parts.value.length > LONG_VALUE_CHARS || parts.value.includes("\n"),
	};
}

/** The lines of a nested arg (an object such as a lifecycle event): one line per leaf, keyed by
 *  its path (`event.until`), read in the same kinds as a top-level arg. */
async function nestedLinesOf(
	context: Reader,
	prefix: string,
	value: Record<string, unknown>,
	fieldType: FieldType | undefined
): Promise<ArgumentLine[]> {
	const lines: ArgumentLine[] = [];
	for (const [name, child] of Object.entries(value)) {
		const key = `${prefix}.${name}`;
		const type = childType(fieldType, name);
		if (isPlainObject(child)) {
			lines.push(...(await nestedLinesOf(context, key, child, type)));
			continue;
		}
		const table = scalarIdTableOf(type) as TableNames | null;
		if (table !== null && typeof child === "string") {
			const reference = await referenceOf(context, table, child);
			const isPerson = table === PERSON_TABLE;
			lines.push(
				lineFor({
					key,
					label: fieldLabelOf(name),
					kind: isPerson ? "person" : "id",
					value: reference.name,
					...(isPerson && { people: [reference.name] }),
				})
			);
			continue;
		}
		const labels = enumLabelsOf(type);
		const kind = kindOfArgument(name, labels);
		lines.push(
			lineFor({
				key,
				label: fieldLabelOf(name),
				kind,
				value: textOf(kind, child, labels),
			})
		);
	}
	return lines;
}

/** Whether an arg is a plain object that is not an id: its lines are flattened. */
function isNestedArgument(
	entry: ApprovalCommand,
	key: string,
	value: unknown
): value is Record<string, unknown> {
	return (
		isPlainObject(value) &&
		entry.idArgs?.[key] === undefined &&
		entry.idListArgs?.[key] === undefined
	);
}

/** The lines of one held call: every arg the call passed (a nested arg flattened to its leaves),
 *  each with the record's current value for an update, then the declared defaults the call did not
 *  pass. The approval id is never a line. */
export async function heldLinesOf(
	context: Reader,
	entry: ApprovalCommand,
	args: Record<string, unknown>,
	references: References
): Promise<HeldLines> {
	const current = await currentRecordOf(context, entry, args);
	const passed: ArgumentLine[] = [];
	for (const [key, value] of Object.entries(args)) {
		if (key === APPROVAL_ID_ARG) continue;
		if (isNestedArgument(entry, key, value))
			passed.push(
				...(await nestedLinesOf(context, key, value, entry.fields[key]))
			);
		else {
			const line = lineOf(entry, references, key, value);
			const before = beforeOf(entry, key, current);
			passed.push(before === undefined ? line : { ...line, before });
		}
	}
	const defaults = Object.entries(entry.spec.defaults ?? {})
		.filter(([key]) => !Object.hasOwn(args, key))
		.map(([key, value]) => ({
			...lineOf(entry, references, key, value),
			isDefault: true,
		}));
	return {
		effect: effectSentenceOf(entry.spec),
		effectLabel: effectLabelOf(entry.spec),
		lines: [...passed, ...defaults],
	};
}
