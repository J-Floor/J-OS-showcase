// How a value reads. A field's kind (the manifest's field map) decides its text: a time in the site's
// zone, a date as a date, a zoned string as its instant, an enum as its label (or its stored word, when
// the label set does not name it). Any other value reads as the server sent it. Every app value is
// printable: it cannot break its line or carry control codes.
import type { FieldKind, FieldPresentation, Presentation } from "./manifest.ts";
import { isRecord } from "./guards.ts";
import { dateOnly, zoneDateTime, zoneIso } from "./time.ts";

export const SUCCESS_MARK = "✔";
export const FAILURE_MARK = "✖";
export const ELLIPSIS = "…";
const OPEN_ANGLE = "<";
const ESCAPED_OPEN_ANGLE = "&lt;";
const LINE_BREAK_MARK = "⏎";
const LF = 0x0a;
const CR = 0x0d;
const C0_END = 0x1f;
const DEL = 0x7f;
const C1_END = 0x9f;
const LINE_SEPARATOR = 0x2028;
const PARAGRAPH_SEPARATOR = 0x2029;
const HEX_WIDTH = 4;
const HEX_RADIX = 16;
const ID_KEYS: readonly string[] = ["_id"];
const DATE_ONLY_TEXT = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATE_LENGTH = 10;
const UTC_MIDNIGHT = "T00:00:00Z";
/** The zone name an IXDTF string carries after its instant: `[Europe/Zurich]`. */
const ZONE_OPEN = "[";
const HIDDEN_KINDS: readonly FieldKind[] = ["person", "id", "hidden"];
export const LIST_SEPARATOR = ", ";
const VALUE_WIDTH = 120;
const UNDEFINED_TEXT = "undefined";

/** One argument of a held call, as the server formats it (`ArgumentLine`): its label, and its value as display
 *  text (times in the site zone, enum labels, names for ids). `before` is an update's current value. The CLI prints
 *  the text as given. */
export type NamedLine = {
	key: string;
	label: string;
	kind: string;
	value: string;
	before?: string | undefined;
	isDefault: boolean;
	isLong: boolean;
};

function isControl(code: number): boolean {
	return (
		code <= C0_END ||
		(code >= DEL && code <= C1_END) ||
		code === LINE_SEPARATOR ||
		code === PARAGRAPH_SEPARATOR
	);
}

/** Text that cannot break its line or carry control codes: line breaks show as ⏎,
 *  other control characters as \uXXXX. Every `<` is written as `&lt;`, so no app
 *  value can start a tag: the app-data fence, or any other tag a reader might take for one. */
export function printable(text: string): string {
	let out = "";
	for (const char of text) {
		const code = char.codePointAt(0) ?? 0;
		if (char === OPEN_ANGLE) out += ESCAPED_OPEN_ANGLE;
		else if (code === LF || code === CR) out += LINE_BREAK_MARK;
		else if (isControl(code))
			out += `\\u${code.toString(HEX_RADIX).padStart(HEX_WIDTH, "0")}`;
		else out += char;
	}
	return out;
}

/** JSON text for any value; a value JSON cannot hold (undefined) reads as "undefined". */
export function jsonText(value: unknown): string {
	if (value === undefined) return UNDEFINED_TEXT;
	return JSON.stringify(value);
}

/** Clips an app-data value to the value width, then makes it printable. */
export function clipped(text: string, isFull: boolean): string {
	if (isFull || text.length <= VALUE_WIDTH) return printable(text);
	return printable(`${text.slice(0, VALUE_WIDTH - 1)}${ELLIPSIS}`);
}

function parsedDate(value: number | string): Date | null {
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? null : date;
}

/** The text a value reads as under its presentation, or undefined when the kind does not fit the value. */
function kindText(presentation: FieldPresentation, value: unknown, zone: string): string | undefined {
	const { kind, labels } = presentation;
	if (kind === "time") return instantText(value, zone);
	if (kind === "date") return dateText(value);
	if (kind === "zoned") return zonedText(value, zone);
	if (kind === "enum") return enumText(value, labels);
	return undefined;
}

function instantText(value: unknown, zone: string): string | undefined {
	if (typeof value !== "number") return undefined;
	const date = parsedDate(value);
	return date === null ? undefined : zoneDateTime(date, zone);
}

/** A date-only value: epoch milliseconds at UTC midnight, or its `YYYY-MM-DD` text. */
function dateText(value: unknown): string | undefined {
	if (typeof value === "number") {
		const date = parsedDate(value);
		return date === null ? undefined : dateOnly(date);
	}
	if (typeof value !== "string" || !DATE_ONLY_TEXT.test(value)) return undefined;
	const date = parsedDate(`${value}${UTC_MIDNIGHT}`);
	return date === null ? undefined : dateOnly(date);
}

/** A zoned value, shown as the instant it names in the site's zone. */
function zonedText(value: unknown, zone: string): string | undefined {
	if (typeof value !== "string") return undefined;
	const zoneAt = value.indexOf(ZONE_OPEN);
	const date = parsedDate(zoneAt < 0 ? value : value.slice(0, zoneAt));
	return date === null ? undefined : zoneDateTime(date, zone);
}

/** An enum value reads as its label when its label set names it, else as its stored word (a list reads as its
 *  words joined). A number reads as its word too, so `days: 7` reads `Last 7 days`. Anything else is left to the JSON form. */
function enumText(value: unknown, labels: FieldPresentation["labels"]): string | undefined {
	if (Array.isArray(value)) {
		const words = value.map((item) => enumWord(item, labels));
		return words.every((word) => word !== undefined) ? words.join(LIST_SEPARATOR) : undefined;
	}
	return enumWord(value, labels);
}

/** One enum value's word: its label, else its stored word. Undefined for a value that is not a word or a number. */
function enumWord(value: unknown, labels: FieldPresentation["labels"]): string | undefined {
	if (typeof value !== "string" && typeof value !== "number") return undefined;
	const stored = String(value);
	return labels !== undefined && Object.hasOwn(labels, stored) ? labels[stored] : stored;
}

/** A field's presentation, or undefined when the map does not name it (an inherited name is not a field). */
function presentationOf(presentation: Presentation, key: string): FieldPresentation | undefined {
	return Object.hasOwn(presentation.fields, key) ? presentation.fields[key] : undefined;
}

/** A value's text under its field's presentation: undefined when the field has none, or its kind does not fit the value. */
function presentedText(key: string, value: unknown, presentation: Presentation): string | undefined {
	const field = presentationOf(presentation, key);
	return field === undefined ? undefined : kindText(field, value, presentation.siteTimeZone);
}

/** A field's line text. Its kind decides how it reads; a value the kind does not fit reads as it is. */
export function formatValue(key: string, value: unknown, presentation: Presentation, isFull: boolean): string {
	const presented = presentedText(key, value, presentation);
	if (presented !== undefined) return printable(presented);
	if (typeof value === "string") return clipped(value, isFull);
	return clipped(jsonText(value), isFull);
}

/** Whether a field is kept out of the output unless `--full` asks for it. */
export function isHidden(key: string, presentation: Presentation, isFull: boolean): boolean {
	const kind = presentationOf(presentation, key)?.kind;
	return !isFull && kind !== undefined && HIDDEN_KINDS.includes(kind);
}

/** The first text among the given keys of a record. */
function firstText(item: Record<string, unknown>, keys: readonly string[]): string | undefined {
	return keys.map((key) => item[key]).find((value): value is string => typeof value === "string");
}

/** The id a record carries (its `_id`), or undefined. */
export function idTextOf(record: Record<string, unknown>): string | undefined {
	return firstText(record, ID_KEYS);
}

/** One held argument as a line: its label and value, `before → value` for an update, and `(default)` for a
 *  declared default the call did not pass. Values are never clipped. */
export function namedLineText(line: NamedLine): string {
	const change = line.before === undefined ? line.value : `${line.before} → ${line.value}`;
	const suffix = line.isDefault ? " (default)" : "";
	return `${printable(line.label)}: ${printable(change)}${suffix}`;
}

/** The held arguments as JSON: each arg's name, its label, the values the server formatted, and any current value an update reads. */
export function namedLinesJson(lines: readonly NamedLine[]): Record<string, unknown>[] {
	return lines.map((line) => ({
		key: line.key,
		label: line.label,
		value: line.value,
		...(line.before === undefined ? {} : { before: line.before }),
		isDefault: line.isDefault,
	}));
}

/** A time or date in JSON: an instant is ISO 8601 with the site zone's offset, a date is YYYY-MM-DD. Otherwise undefined. */
function jsonInstant(kind: FieldKind, value: unknown, zone: string): string | undefined {
	if (typeof value !== "number") return undefined;
	const date = parsedDate(value);
	if (date === null) return undefined;
	if (kind === "time") return zoneIso(date, zone);
	return kind === "date" ? date.toISOString().slice(0, ISO_DATE_LENGTH) : undefined;
}

/** The result as JSON: the server's values, nothing hidden. The field map gives times as ISO 8601 and dates as YYYY-MM-DD; every other value is the server's, enum values as stored. */
export function jsonValue(value: unknown, presentation: Presentation, key = ""): unknown {
	const kind = presentationOf(presentation, key)?.kind;
	const shown = kind === "time" || kind === "date" ? jsonInstant(kind, value, presentation.siteTimeZone) : undefined;
	if (shown !== undefined) return shown;
	if (Array.isArray(value)) return value.map((item) => jsonValue(item, presentation, key));
	if (isRecord(value))
		return Object.fromEntries(
			Object.entries(value).map(([name, item]) => [name, jsonValue(item, presentation, name)])
		);
	return value;
}
