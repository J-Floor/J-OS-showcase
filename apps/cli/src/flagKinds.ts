// The flag-kind table: one entry per kind a flag takes. Each entry says how the flag reads what
// the person typed, how its help shows the format, and an example. Every command's flags use it,
// so no command has a format of its own. The kind of a flag comes from flags.ts (the args validator
// and the manifest's field map).
import { CalendarDateTime, toZoned } from "@internationalized/date";
import { err, ok, Result } from "neverthrow";

import { CliError, usageError } from "./cliError.ts";
import type { ArgumentKind, ArgumentSpec } from "./flagSpecs.ts";

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const ZONED_LOCAL_PATTERN = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})$/;
const REGEXP_SPECIAL = /[.*+?^${}()|[\]\\/]/g;
const ISO_DATE_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const LIST_SEPARATOR = ",";
const LIST_ELLIPSIS = "...";
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const SAMPLE_ID = "k57example000000000000000000000";
/** Fake names for a table the server declares no examples for. */
const SAMPLE_NAME_FALLBACK: readonly [string, string] = ["Example name", "Example other name"];
const SAMPLE_TIME = "2026-12-17T18:00:00+01:00";
const SAMPLE_DATE = "2026-12-31";
const SAMPLE_ZONED = "2026-12-17 18:00";
const LIST_SAMPLE_COUNT = 2;
const SAMPLE_JSON = '{"key":"value"}';
const SAMPLE_TEXT = "some text";
const SAMPLE_NUMBER = "3";

/** Two values per time-like kind, in order: the first flag of a kind takes the first (a start), the next takes the second (an end). */
const SAMPLE_SERIES: Readonly<Partial<Record<ArgumentKind, readonly [string, string]>>> = {
	zoned: [SAMPLE_ZONED, "2026-12-17 21:00"],
	date: [SAMPLE_DATE, "2027-01-07"],
	time: [SAMPLE_TIME, "2026-12-17T21:00:00+01:00"],
};

/** A full zoned string: its instant, then the site zone's name in brackets. */
function zonedFullPatternOf(zone: string): RegExp {
	const zoneName = zone.replaceAll(REGEXP_SPECIAL, "\\$&");
	return new RegExp(`^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}(:\\d{2})?([+-]\\d{2}:\\d{2})?\\[${zoneName}\\]$`);
}

/** The epoch ms of a calendar date at UTC midnight, or undefined when the text is not a real date. */
function utcMidnight(year: number, month: number, day: number): number | undefined {
	const ms = Date.UTC(year, month - 1, day);
	const date = new Date(ms);
	return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? ms : undefined;
}

/** One kind's entry: its help format, its example, and how it reads the typed text. */
type KindEntry = {
	/** The format shown in help after the flag, e.g. `<YYYY-MM-DD>`. */
	placeholder: (spec: ArgumentSpec) => string;
	/** One value that the format accepts, shown in help and in the example line. `index` tells the
	 *  values of one list apart, so a list's example names two different records. */
	example: (spec: ArgumentSpec, index: number) => string;
	/** Reads the typed text. An error names the flag and the format it takes. */
	parse: (raw: string, spec: ArgumentSpec) => Result<unknown, CliError>;
	/** What a value of this kind is, in a stdin error: `"date" must be ${words}`. */
	words: (spec: ArgumentSpec) => string;
	/** Whether a stdin value fits the kind. A date or an instant may also be the server's own value (epoch ms), and a numeric choice its number. */
	fits: (spec: ArgumentSpec, value: unknown) => boolean;
	/** Whether stdin text reads in this kind's own format (`2026-12-31`, `2026-12-17 18:00`), as the flag reads it. */
	readsText: boolean;
};

function formatError(spec: ArgumentSpec, expected: string): CliError {
	return usageError(`--${spec.flag} takes ${expected}.`);
}

function parseDate(raw: string, spec: ArgumentSpec): Result<unknown, CliError> {
	const match = DATE_PATTERN.exec(raw);
	const ms = match === null ? undefined : utcMidnight(Number(match[1]), Number(match[2]), Number(match[3]));
	if (ms === undefined) return err(formatError(spec, "a date as YYYY-MM-DD, e.g. " + SAMPLE_DATE));
	return ok(spec.numeric === true ? ms : raw);
}

/** Whether an hour and a minute are a clock time. */
function isClockTime(hour: number, minute: number): boolean {
	return hour < HOURS_PER_DAY && minute < MINUTES_PER_HOUR;
}

/**
 * The zoned string of a `YYYY-MM-DD HH:MM` wall-clock text in the site zone, or undefined when it is not a
 * real time. A time the clocks skip reads as the later instant, and one they repeat as the earlier one: the
 * server's own disambiguation (`composeZoned`, "compatible").
 */
function zonedFromLocal(text: string, zone: string): string | undefined {
	const local = ZONED_LOCAL_PATTERN.exec(text);
	if (local === null) return undefined;
	const [, date = "", hour = "", minute = ""] = local;
	const [year = 0, month = 0, day = 0] = date.split("-").map(Number);
	if (utcMidnight(year, month, day) === undefined || !isClockTime(Number(hour), Number(minute))) return undefined;
	const wall = new CalendarDateTime(year, month, day, Number(hour), Number(minute));
	return toZoned(wall, zone, "compatible").toString();
}

function parseZoned(raw: string, spec: ArgumentSpec): Result<unknown, CliError> {
	// A zoned flag always carries the site zone (flagSpecs.ts reads it from the manifest).
	const zone = spec.zone;
	if (zone === undefined) return err(formatError(spec, ZONED_WORDS));
	const text = raw.trim();
	const local = zonedFromLocal(text, zone);
	if (local !== undefined) return ok(local);
	if (zonedFullPatternOf(zone).test(text)) return ok(text);
	return err(formatError(spec, `a time as "YYYY-MM-DD HH:MM" in the site time (${zone}), e.g. "${SAMPLE_ZONED}"`));
}

function parseTime(raw: string, spec: ArgumentSpec): Result<unknown, CliError> {
	const ms = ISO_DATE_TIME_PATTERN.test(raw) ? Date.parse(raw) : Number.NaN;
	if (Number.isNaN(ms)) return err(formatError(spec, `an ISO date-time with its offset, e.g. ${SAMPLE_TIME}`));
	return ok(ms);
}

function parseNumber(raw: string, spec: ArgumentSpec): Result<unknown, CliError> {
	const value = Number(raw);
	return raw.trim() !== "" && Number.isFinite(value) ? ok(value) : err(formatError(spec, "a number"));
}

/** A choice word with its label, when the server declares one: `backlog (Backlog)`. */
function choiceText(spec: ArgumentSpec, word: string): string {
	const label = spec.choiceLabels?.[word];
	return label === undefined ? word : `${word} (${label})`;
}

function parseChoice(raw: string, spec: ArgumentSpec): Result<unknown, CliError> {
	const choices = spec.choices ?? [];
	if (!choices.includes(raw)) return err(usageError(`--${spec.flag} takes one of: ${choices.map((word) => choiceText(spec, word)).join(", ")}.`));
	return ok(spec.numeric === true ? Number(raw) : raw);
}

function parseJson(raw: string, spec: ArgumentSpec): Result<unknown, CliError> {
	return Result.fromThrowable(
		() => JSON.parse(raw) as unknown,
		() => formatError(spec, "JSON, e.g. " + (spec.array === true ? `[${SAMPLE_JSON}]` : SAMPLE_JSON))
	)();
}

function noPlaceholder(): string {
	return "";
}

function noExample(): string {
	return "";
}
const TEXT_KIND_WORDS = "text";
const NUMBER_WORDS = "a number";
const ID_WORDS = "an id";
const DATE_WORDS = "a date, as epoch milliseconds or YYYY-MM-DD text";
const TIME_WORDS = "a time, as an ISO date-time with its offset or epoch milliseconds";
const ZONED_WORDS = "a zoned time string";
const LIST_WORDS = "a list";
const GROUP_WORDS = "an object of one member";
const BOOLEAN_WORDS = "true or false";
const JSON_WORDS = "JSON";

/** The value checks the kinds share: a finite number, and text. */
function isNumber(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

function isText(value: unknown): value is string {
	return typeof value === "string";
}

const KIND_ENTRIES: Record<ArgumentKind, KindEntry> = {
	string: {
		placeholder: () => "<text>",
		example: () => SAMPLE_TEXT,
		parse: (raw) => ok(raw),
		words: () => TEXT_KIND_WORDS,
		fits: (_, value) => isText(value),
		readsText: false,
	},
	number: {
		placeholder: () => "<number>",
		example: () => SAMPLE_NUMBER,
		parse: parseNumber,
		words: () => NUMBER_WORDS,
		fits: (_, value) => isNumber(value),
		readsText: false,
	},
	boolean: {
		placeholder: noPlaceholder,
		example: noExample,
		parse: (raw) => ok(raw),
		words: () => BOOLEAN_WORDS,
		fits: (_, value) => typeof value === "boolean",
		readsText: false,
	},
	json: {
		placeholder: (spec) => (spec.array === true ? "'[<json>]'" : "'<json>'"),
		example: (spec) => (spec.array === true ? `[${SAMPLE_JSON}]` : SAMPLE_JSON),
		parse: parseJson,
		words: () => JSON_WORDS,
		fits: () => true,
		readsText: false,
	},
	id: {
		placeholder: (spec) => (spec.resolvable === true ? "<id or name>" : "<id>"),
		example: (spec, index) => (spec.resolvable === true ? sampleNameOf(spec, index) : SAMPLE_ID),
		parse: (raw) => ok(raw.trim()),
		words: () => ID_WORDS,
		fits: (_, value) => isText(value),
		readsText: false,
	},
	choice: {
		placeholder: (spec) => `<${(spec.choices ?? []).join("|")}>`,
		example: (spec) => spec.choices?.[0] ?? "",
		parse: parseChoice,
		words: (spec) => `one of ${(spec.choices ?? []).join(", ")}`,
		fits: (spec, value) =>
			(isText(value) || typeof value === "number") && (spec.choices ?? []).includes(String(value)),
		readsText: true,
	},
	date: {
		placeholder: () => "<YYYY-MM-DD>",
		example: (_spec, position) => sampleOf("date", position),
		parse: parseDate,
		words: () => DATE_WORDS,
		fits: (spec, value) => isText(value) || (spec.numeric === true && isNumber(value)),
		readsText: true,
	},
	time: {
		placeholder: () => "<ISO date-time>",
		example: (_spec, position) => sampleOf("time", position),
		parse: parseTime,
		words: () => TIME_WORDS,
		fits: (_, value) => isText(value) || isNumber(value),
		readsText: true,
	},
	zoned: {
		placeholder: () => '"YYYY-MM-DD HH:MM"',
		example: (_spec, position) => sampleOf("zoned", position),
		parse: parseZoned,
		words: () => ZONED_WORDS,
		fits: (_, value) => isText(value),
		readsText: true,
	},
	list: {
		placeholder: noPlaceholder,
		example: noExample,
		parse: (raw) => ok(raw),
		words: () => LIST_WORDS,
		fits: (_, value) => Array.isArray(value),
		readsText: false,
	},
	group: {
		placeholder: noPlaceholder,
		example: noExample,
		parse: (raw) => ok(raw),
		words: () => GROUP_WORDS,
		fits: (_, value) => typeof value === "object" && value !== null && !Array.isArray(value),
		readsText: false,
	},
};

/** The sample of a time-like kind at a position among the command's flags of that kind. */
function sampleOf(kind: ArgumentKind, position: number): string {
	const series = SAMPLE_SERIES[kind] ?? [SAMPLE_TEXT, SAMPLE_TEXT];
	return series[position % LIST_SAMPLE_COUNT] ?? series[0];
}

/**
 * Each time-like flag's position among the command's flags of its kind, by flag arg name: the first
 * `zoned` flag is 0 (a start), the second is 1 (an end, later than the start).
 */
export function examplePositionsOf(specs: readonly ArgumentSpec[]): Map<string, number> {
	const seen = new Map<ArgumentKind, number>();
	const positions = new Map<string, number>();
	for (const spec of specs) {
		if (SAMPLE_SERIES[spec.kind] === undefined) continue;
		const count = seen.get(spec.kind) ?? 0;
		positions.set(spec.name, count);
		seen.set(spec.kind, count + 1);
	}
	return positions;
}

/** A fake name a table's record can be called by: the first or the second of the list example. */
function sampleNameOf(spec: ArgumentSpec, index: number): string {
	const names = spec.examples !== undefined && spec.examples.length > 0 ? spec.examples : [SAMPLE_NAME_FALLBACK[0], SAMPLE_NAME_FALLBACK[1]];
	return names[index % names.length] ?? names[0] ?? "";
}

/** The entry for a kind. */
function entryOf(kind: ArgumentKind): KindEntry {
	return KIND_ENTRIES[kind];
}

/** The words a value of the flag's kind is named by in a stdin error: a choice names its words. */
export function kindWordsOf(spec: ArgumentSpec): string {
	return entryOf(spec.kind).words(spec);
}

/** Whether a stdin value fits the flag's kind. A kind with no check takes any JSON value. */
export function fitsKind(spec: ArgumentSpec, value: unknown): boolean {
	return entryOf(spec.kind).fits(spec, value);
}

/** Whether a kind's stdin text reads in the flag's own format, as the flag reads it. */
export function readsText(kind: ArgumentKind): boolean {
	return entryOf(kind).readsText;
}

/** The format a flag shows in help, e.g. `<YYYY-MM-DD>`. A list repeats its element's format. */
export function placeholderOf(spec: ArgumentSpec): string {
	if (spec.entityKey !== undefined) return "<table>:<name or id>";
	if (spec.kind === "boolean") return "";
	if (spec.kind === "list") return `${entryOf(spec.item ?? "string").placeholder(spec)}${LIST_SEPARATOR}${LIST_ELLIPSIS}`;
	if (spec.kind === "group") return `<${(spec.members ?? []).map((member) => member.tag ?? "").join("|")}>`;
	return entryOf(spec.kind).placeholder(spec);
}

/** One value the flag accepts, shown as its example in help. */
export function exampleOf(spec: ArgumentSpec, position = 0): string {
	if (spec.entityKey !== undefined) return spec.entityKeyExample ?? `${spec.entityKey[0] ?? ""}:${SAMPLE_TEXT}`;
	if (spec.kind === "list") {
		const item = entryOf(spec.item ?? "string");
		const examples = Array.from({ length: LIST_SAMPLE_COUNT }, (_, index) => item.example({ ...spec, kind: spec.item ?? "string" }, index));
		return examples.join(LIST_SEPARATOR);
	}
	return entryOf(spec.kind).example(spec, position);
}

/** Reads one typed value of a flag. A list splits on commas and reads each part as its element kind. */
export function parseFlagValue(spec: ArgumentSpec, raw: string): Result<unknown, CliError> {
	if (spec.kind !== "list") return entryOf(spec.kind).parse(raw, spec);
	const parts = raw.split(LIST_SEPARATOR).map((part) => part.trim());
	if (parts.some((part) => part === "")) return err(formatError(spec, "a comma-separated list with no empty item"));
	const values: unknown[] = [];
	for (const part of parts) {
		const value = entryOf(spec.item ?? "string").parse(part, { ...spec, kind: spec.item ?? "string" });
		if (value.isErr()) return err(value.error);
		values.push(value.value);
	}
	return ok(values);
}
