// The flag specs of a command, read from its args validator (the `exportArgs()` JSON) and the
// manifest's field map (`fields`, which says how a string or a number reads: a date, a zoned time,
// a person's id). A spec says what a flag takes; flagKinds.ts holds its format, and flags.ts reads the argv.
import { err, ok, type Result } from "neverthrow";

import { CliError, MANIFEST_INVALID_CODE } from "./cliError.ts";
import { EXIT_FAILED } from "./exitCodes.ts";
import { isRecord, isStringArray } from "./guards.ts";
import type { FieldMap, TableInfo } from "./manifest.ts";

export type ArgumentKind =
	| "string"
	| "id"
	| "number"
	| "boolean"
	| "json"
	| "choice"
	| "date"
	| "time"
	| "zoned"
	| "list"
	| "group";

export type ArgumentSpec = {
	/** The Convex argument name, e.g. `personId`. */
	name: string;
	/** The flag: the arg name in kebab case, minus a trailing `Id`/`Ids`. An arg named `id`/`ids` takes its table's singular (`--person`). */
	flag: string;
	kind: ArgumentKind;
	optional: boolean;
	/** The Convex table an id points at, e.g. `people`. Set for an id, and for a list of ids. */
	table?: string | undefined;
	/** Set on an id the server can resolve from a name (the manifest marks it). */
	resolvable?: boolean | undefined;
	/** The allowed words of a choice; the tags of a tagged group. */
	choices?: readonly string[] | undefined;
	/** A choice's label per word, as the server declares it (`backlog` reads `Backlog`). */
	choiceLabels?: Readonly<Record<string, string>> | undefined;
	/** A resolvable id's fake names, as the server declares its table: help shows them in an example. */
	examples?: readonly string[] | undefined;
	/** An entity-key arg's example key, built from a declared table's first example. */
	entityKeyExample?: string | undefined;
	/** The validator unions the kind with null: the flag takes a value, and `--no-<flag>` sends null. */
	clearable?: boolean | undefined;
	/** A date is epoch ms at UTC midnight (`numeric`) or the YYYY-MM-DD text the server takes. A choice of numbers is numeric too. */
	numeric?: boolean | undefined;
	/** A list's element kind: a comma-separated flag reads each part as this kind. */
	item?: ArgumentKind | undefined;
	/** A JSON array (a list whose elements the CLI cannot split): the flag takes the whole array as JSON. */
	array?: boolean | undefined;
	/** A string that names a record by its table key, `<table>:<id>`: the tables it may name. A name after one of them resolves to its id. */
	entityKey?: readonly string[] | undefined;
	/** A union of objects: the field that tags each member (e.g. `kind`), when every member has a literal one. */
	tagKey?: string | undefined;
	/** A union of objects: one group member per object. Its fields are the flags it takes. */
	members?: readonly GroupMember[] | undefined;
	/** A zoned or time flag: the site zone its wall-clock text is read in (the manifest's `siteTimeZone`). */
	zone?: string | undefined;
};

/** One member of a union of objects. `tag` is its literal value of the group's tag field, when it has one. */
export type GroupMember = { tag?: string; fields: ArgumentSpec[] };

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
/** The display flag of a list's page size. A command with its own `limit` argument gives up this flag. */
export const LIMIT_FLAG = "limit";
/** The Convex name of the pagination argument. A command that takes it is paged by the CLI. */
export const PAGINATION_ARG = "paginationOpts";
/** The field-map kinds that change how a string or a number reads. */
const DATE_KIND = "date";
const TIME_KIND = "time";
const ZONED_KIND = "zoned";
const PERSON_KIND = "person";
/** The table a person field's id points at. */
/** The field kind of a person's id: the table is the one the server declares with the noun `person`. */
const PERSON_NOUN = "person";
const PLURAL_S_SUFFIX = "s";
/** The arg names that take their table's singular as the flag: `id` and `ids`. */
const ID_ARGUMENT_NAMES: readonly string[] = ["id", "ids"];
/** The trailing word that names an id arg. Its flag is the arg name without it: `hostedById` is `--hosted-by`. */
const ID_SUFFIX = /Ids?$/;
const UNDERSCORE = "_";
const ELEMENT_KINDS: readonly ArgumentKind[] = ["string", "id", "number", "choice"];
const NUMBER_TYPES: readonly string[] = ["number", "float64", "int64"];

/** What the specs read from the manifest: how each named field reads, and each resolvable table as the server declares it. */
type SpecContext = { fields: FieldMap; tables: Readonly<Record<string, TableInfo>>; siteTimeZone?: string };
const NO_CONTEXT: SpecContext = { fields: {}, tables: {} };

/** A validator node, as `exportArgs()` writes it: a type, and what the type holds. */
type Node = { type?: unknown; tableName?: unknown; value?: unknown; label?: unknown };
/** An argument's validator: its field type, whether it is optional, and whether a name resolves to it. */
type Validator = { fieldType?: unknown; optional?: unknown; resolvable?: unknown; entityKey?: unknown };
type Leaf = Pick<ArgumentSpec, "kind" | "table" | "resolvable" | "choices" | "choiceLabels" | "numeric" | "item" | "array" | "examples" | "zone">;

function toFlag(name: string): string {
	// oxlint-disable-next-line no-restricted-properties -- a flag name is a CLI token, not UI text
	return name.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

function nodeOf(value: unknown): Node {
	return isRecord(value) ? value : {};
}

/** The fields of an object node, or none. */
function fieldsOf(node: Node): Record<string, unknown> {
	return isRecord(node.value) ? node.value : {};
}

/**
 * The flag word of a table: its singular, in flag form. `people` is `person`, `events` is `event`,
 * `chatSuggestions` is `chat-suggestion`. An id's flag is this word, whatever the server arg is called.
 */
function flagWordOfTable(table: string, tables: SpecContext["tables"]): string {
	const declared = tables[table]?.noun;
	if (declared !== undefined) return toFlag(declared);
	const words = toFlag(table).replaceAll(UNDERSCORE, "");
	return words.endsWith(PLURAL_S_SUFFIX) ? words.slice(0, -1) : words;
}

/** The fake names a table's help example shows, as the server declares them. */
function examplesOf(table: string | undefined, tables: SpecContext["tables"]): string[] | undefined {
	return table === undefined ? undefined : tables[table]?.examples;
}

/** The table a name is declared under with this noun, from the server's tables. */
function tableWithNoun(tables: SpecContext["tables"], noun: string): string | undefined {
	return Object.keys(tables).find((table) => tables[table]?.noun === noun);
}

/**
 * The words of a union of literals, e.g. `"people" | "perks"` or `7 | 30`, as text. Undefined for any
 * other union. `numeric` is set when the literals are numbers, so the value is sent as a number.
 */
function choicesOf(node: Node): { words: string[]; numeric: boolean; labels?: Record<string, string> } | undefined {
	const members = node.value;
	if (node.type !== "union" || !Array.isArray(members)) return undefined;
	const literals = members.map((member: unknown) => (isRecord(member) && member.type === "literal" ? member.value : undefined));
	const isWord = literals.every((value) => typeof value === "string");
	const isNumber = literals.every((value) => typeof value === "number");
	if (literals.length === 0 || !(isWord || isNumber)) return undefined;
	const labels = Object.fromEntries(
		(members as Node[]).flatMap((member) =>
			typeof member.label === "string" ? [[String(member.value), member.label] as const] : []
		)
	);
	const hasLabels = Object.keys(labels).length > 0;
	return { words: literals.map((value) => String(value)), numeric: isNumber, ...(hasLabels ? { labels } : {}) };
}

/** The one literal a node holds, e.g. `"guest"` in `v.literal("guest")`. Undefined otherwise. */
function literalOf(node: Node): string | undefined {
	return node.type === "literal" && typeof node.value === "string" ? node.value : undefined;
}

/** The non-null member of a union of a type and null, e.g. `string | null`. Undefined for any other union. */
function nullableOf(node: Node): Node | undefined {
	const members = node.value;
	if (node.type !== "union" || !Array.isArray(members) || members.length !== 2) return undefined;
	const [first, second] = members.map((member) => nodeOf(member));
	if (second?.type === "null") return first;
	return first?.type === "null" ? second : undefined;
}

/** The members of a union of objects, or undefined when the union holds anything else. */
function objectMembersOf(node: Node): Node[] | undefined {
	const members = node.value;
	if (node.type !== "union" || !Array.isArray(members)) return undefined;
	const nodes = members.map((member) => nodeOf(member));
	return nodes.length > 0 && nodes.every((member) => member.type === "object") ? nodes : undefined;
}

function tableOf(node: Node): string | undefined {
	return typeof node.tableName === "string" ? node.tableName : undefined;
}

/** An id: its table, and whether a name resolves to it. */
function idLeaf(node: Node, isResolvable: boolean, tables: SpecContext["tables"]): Leaf {
	const table = tableOf(node);
	return { kind: "id", table, resolvable: isResolvable || undefined, examples: examplesOf(table, tables) };
}

/** A string the field map names: a zoned time, a date as text, or a person's id. Otherwise a plain string. */
function stringLeaf(fieldKind: string | undefined, context: SpecContext): Leaf {
	const { tables } = context;
	if (fieldKind === ZONED_KIND) return { kind: "zoned", zone: context.siteTimeZone };
	if (fieldKind === DATE_KIND) return { kind: "date", numeric: false };
	if (fieldKind === PERSON_KIND) {
		const table = tableWithNoun(tables, PERSON_NOUN);
		return { kind: "id", table, resolvable: true, examples: examplesOf(table, tables) };
	}
	return { kind: "string" };
}

/** A number the field map names: a date (epoch ms) or an instant. Otherwise a plain number. */
function numberLeaf(fieldKind: string | undefined, zone: string | undefined): Leaf {
	if (fieldKind === DATE_KIND) return { kind: "date", numeric: true };
	if (fieldKind === TIME_KIND) return { kind: "time", zone };
	return { kind: "number" };
}

/**
 * A list: its element's kind, read from each comma-separated part. An element the CLI cannot split
 * (an object, say) makes the whole list one JSON array, so `--links '[{...}]'` reads as the server sent it.
 */
function listLeaf(node: Node, name: string, context: SpecContext, isResolvable: boolean): Leaf {
	const item = leafOf(nodeOf(node.value), name, context, isResolvable);
	if (!ELEMENT_KINDS.includes(item.kind)) return { kind: "json", array: true };
	return {
		kind: "list",
		item: item.kind,
		zone: item.zone,
		table: item.table,
		resolvable: isResolvable || undefined,
		choices: item.choices,
		choiceLabels: item.choiceLabels,
		examples: item.examples,
	};
}

/** The kind of a leaf: the validator's type, refined by the field map for a string or a number. */
function leafOf(node: Node, name: string, context: SpecContext, isResolvable: boolean): Leaf {
	const fieldKind = context.fields[name]?.kind;
	const choices = choicesOf(node);
	if (node.type === "id") return idLeaf(node, isResolvable, context.tables);
	if (node.type === "array") return listLeaf(node, name, context, isResolvable);
	if (choices !== undefined)
		return {
			kind: "choice",
			choices: choices.words,
			...(choices.labels === undefined ? {} : { choiceLabels: choices.labels }),
			...(choices.numeric ? { numeric: true } : {}),
		};
	if (node.type === "string") return stringLeaf(fieldKind, context);
	if (NUMBER_TYPES.includes(String(node.type))) return numberLeaf(fieldKind, context.siteTimeZone);
	if (node.type === "boolean") return { kind: "boolean" };
	return { kind: "json" };
}

/** The arg name without a trailing `Id` or `Ids`. An arg named exactly `id` or `ids` keeps its name. */
function stemOf(name: string): string {
	const stem = name.replace(ID_SUFFIX, "");
	return stem === "" ? name : stem;
}

/**
 * The flag of an arg: its name in kebab case, minus a trailing `Id`/`Ids`. An arg named `id` or `ids`
 * takes its table's singular (`people` gives `--person`). A list keeps the singular word.
 */
function flagOf(name: string, leaf: Leaf, tables: SpecContext["tables"]): string {
	if (leaf.table !== undefined && ID_ARGUMENT_NAMES.includes(name)) return flagWordOfTable(leaf.table, tables);
	return toFlag(stemOf(name));
}

/** Whether a command takes its own `limit` argument, so the display `--limit` is not offered for it. */
export function hasOwnLimit(specs: readonly ArgumentSpec[]): boolean {
	return specs.some((spec) => spec.flag === LIMIT_FLAG);
}

/** A flag spec for one named validator: a union of objects becomes a group, anything else a leaf. */
/** A `<table>:<example name>` key for a table that declares examples. */
function sampleEntityKeyOf(table: string, tables: SpecContext["tables"]): string | undefined {
	const [first] = tables[table]?.examples ?? [];
	return first === undefined ? undefined : `${table}:${first}`;
}

function specOf(name: string, validator: Validator, context: SpecContext): ArgumentSpec {
	const isOptional = validator.optional === true;
	const isResolvable = validator.resolvable === true;
	const node = nodeOf(validator.fieldType);
	const nonNull = nullableOf(node);
	const base = nonNull ?? node;
	const members = objectMembersOf(base);
	if (members !== undefined) return groupOf(name, isOptional, members, context);
	const leaf = leafOf(base, name, context, isResolvable);
	const keyTables = leaf.kind === "string" && isStringArray(validator.entityKey) ? validator.entityKey : undefined;
	const keyExample = keyTables?.map((table) => sampleEntityKeyOf(table, context.tables)).find((text) => text !== undefined);
	return {
		name,
		flag: flagOf(name, leaf, context.tables),
		optional: isOptional,
		...(nonNull === undefined ? {} : { clearable: true }),
		...leaf,
		...(keyTables === undefined ? {} : { entityKey: keyTables, entityKeyExample: keyExample }),
	};
}

/** The field of a member object: its validator. */
function memberField(member: Node, key: string): Validator {
	const field = fieldsOf(member)[key];
	return isRecord(field) ? field : {};
}

/** The tag field of a union of objects: a key every member has, with a literal value in each. */
function tagKeyOf(members: readonly Node[]): string | undefined {
	const [first] = members;
	if (first === undefined) return undefined;
	return Object.keys(fieldsOf(first)).find((key) =>
		members.every((member) => literalOf(nodeOf(memberField(member, key).fieldType)) !== undefined)
	);
}

/** One member of a union of objects: its tag, and the flags of its other fields. */
function memberOf(member: Node, tagKey: string | undefined, context: SpecContext): GroupMember {
	const tag = tagKey === undefined ? undefined : literalOf(nodeOf(memberField(member, tagKey).fieldType));
	const fieldSpecs = Object.keys(fieldsOf(member))
		.filter((key) => key !== tagKey)
		.map((key) => specOf(key, memberField(member, key), context));
	return { ...(tag === undefined ? {} : { tag }), fields: fieldSpecs };
}

/**
 * A union of objects: one group, with one member per object. A tagged union's member is picked by
 * its tag (`--kind guest`); an untagged one by the flags a member takes (`--person` or `--entity`).
 */
function groupOf(name: string, isOptional: boolean, members: readonly Node[], context: SpecContext): ArgumentSpec {
	const tagKey = tagKeyOf(members);
	const memberSpecs = members.map((member) => memberOf(member, tagKey, context));
	const tags = memberSpecs.flatMap((member) => (member.tag === undefined ? [] : [member.tag]));
	return {
		name,
		flag: toFlag(stemOf(name)),
		kind: "group",
		optional: isOptional,
		...(tagKey === undefined ? {} : { tagKey, choices: tags }),
		members: memberSpecs,
	};
}

/** Whether an args validator field is an object: the pagination options are one. */
export function isPaginationField(field: unknown): boolean {
	return isRecord(field) && isRecord(field.fieldType) && field.fieldType.type === "object";
}

/**
 * The flags a command takes, read from its args validator JSON. An argument may
 * not use a reserved flag, which is a manifest error; `limit` is the one exception
 * a command may define itself, and then the display `--limit` is not offered for that command.
 */
export function argumentSpecs(args: unknown, context: SpecContext = NO_CONTEXT): Result<ArgumentSpec[], CliError> {
	if (!isRecord(args) || !isRecord(args.value)) return ok([]);
	const specs: ArgumentSpec[] = [];
	for (const [name, field] of Object.entries(args.value)) {
		// The CLI fills the pagination argument itself (see withPagination), so no flag is offered.
		if (name === PAGINATION_ARG && isPaginationField(field)) continue;
		const spec = checkedSpec(name, isRecord(field) ? field : {}, context);
		if (spec.isErr()) return err(spec.error);
		specs.push(spec.value);
	}
	const clash = flagClash(specs);
	return clash === undefined ? ok(specs) : err(clash);
}

/** One member's flag as help and errors name it: `--flag` for an untagged union, `--group tag` for a tagged one. */
export function memberFlagOf(group: ArgumentSpec, member: GroupMember): string {
	return member.tag === undefined ? `--${member.fields[0]?.flag ?? group.flag}` : `--${group.flag} ${member.tag}`;
}

/** The flag spec of one argument. A flag the CLI reserves is a manifest error. */
function checkedSpec(name: string, validator: Validator, context: SpecContext): Result<ArgumentSpec, CliError> {
	const spec = specOf(name, validator, context);
	if (RESERVED_FLAGS.includes(spec.flag) && spec.flag !== LIMIT_FLAG)
		return err(
			new CliError(
				`Command argument "${name}" uses the reserved flag --${spec.flag}. Rename the argument.`,
				EXIT_FAILED,
				{ code: MANIFEST_INVALID_CODE }
			)
		);
	return ok(spec);
}

/** Every spec, a group's members flattened in, with the groups before their members. */
function allSpecsOf(specs: readonly ArgumentSpec[]): ArgumentSpec[] {
	return specs.flatMap((spec) => [spec, ...(spec.members ?? []).flatMap((member) => allSpecsOf(member.fields))]);
}

/**
 * Two args may not take one flag. Alternative members of a union may share a field of the same name
 * (`--until` for two members of `people transition`): only different arg names clash.
 */
function flagClash(specs: readonly ArgumentSpec[]): CliError | undefined {
	const owners = new Map<string, string>();
	for (const spec of allSpecsOf(specs)) {
		const owner = owners.get(spec.flag);
		if (owner !== undefined && owner !== spec.name)
			return new CliError(
				`Command arguments "${owner}" and "${spec.name}" both take --${spec.flag}. Rename one.`,
				EXIT_FAILED,
				{ code: MANIFEST_INVALID_CODE }
			);
		owners.set(spec.flag, spec.name);
	}
	return undefined;
}

/** Every leaf flag of a command's specs, with a group's members flattened in. A server error names one of these. */
export function leafSpecsOf(specs: readonly ArgumentSpec[]): ArgumentSpec[] {
	return specs.flatMap((spec) => (spec.kind === "group" ? (spec.members ?? []).flatMap((member) => leafSpecsOf(member.fields)) : [spec]));
}
