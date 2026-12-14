import { describe, expect, it } from "vitest";

import { manifest } from "../cli/manifest.generated.ts";
import schema from "../schema.ts";

import { fieldLabelsOf } from "./enumLabels.ts";
import {
	FIELD_GROUPS,
	FIELD_PRESENTATION,
	type FieldKind,
} from "./fieldPresentation.ts";

type FieldType = { type: string; tableName?: string; value?: unknown };

type SchemaField = { fieldType: FieldType; optional: boolean };

type Table = { validator: { json: { value: Record<string, SchemaField> } } };

/** One definition of a field: `where` is its place (`doorPositionCache.position`,
 *  `people.door.override`), so a failure names the table that disagrees. */
type Definition = { where: string; name: string; field: SchemaField };

/** Every definition of every field, nested objects included. A name two places share has one entry per place. */
function schemaDefinitions(): Definition[] {
	const tables = (schema as unknown as { tables: Record<string, Table> })
		.tables;
	const found: Definition[] = [];
	function record(where: string, name: string, field: SchemaField): void {
		found.push({ where, name, field });
		walk(field.fieldType, where);
	}
	function walk(fieldType: FieldType, path: string): void {
		if (fieldType.type === "object")
			for (const [name, field] of Object.entries(
				fieldType.value as Record<string, SchemaField>
			))
				record(`${path}.${name}`, name, field);
		else if (fieldType.type === "union")
			for (const member of fieldType.value as FieldType[])
				walk(member, path);
		else if (fieldType.type === "array")
			walk(fieldType.value as FieldType, `${path}[]`);
		else if (fieldType.type === "record")
			walk(
				(fieldType as unknown as { values: SchemaField }).values
					.fieldType,
				path
			);
	}
	for (const [tableName, table] of Object.entries(tables))
		for (const [name, field] of Object.entries(table.validator.json.value))
			record(`${tableName}.${name}`, name, field);
	return found;
}

/** The args each command takes, as the manifest carries them, with the command id. Fields nested in
 *  an object or a union member are args too (a union's members name their own fields). */
function manifestArguments(): {
	where: string;
	name: string;
	field: SchemaField;
}[] {
	const found: { where: string; name: string; field: SchemaField }[] = [];
	function walk(where: string, fieldType: FieldType): void {
		if (fieldType.type === "object")
			for (const [name, field] of Object.entries(
				fieldType.value as Record<string, SchemaField>
			)) {
				found.push({ where: `${where}.${name}`, name, field });
				walk(where, field.fieldType);
			}
		else if (fieldType.type === "union")
			for (const member of fieldType.value as FieldType[])
				walk(where, member);
		else if (fieldType.type === "array")
			walk(where, fieldType.value as FieldType);
	}
	for (const command of manifest.commands) {
		const args = command.args as { value?: Record<string, SchemaField> };
		const fields = Object.entries(args.value ?? {});
		for (const [name, field] of fields) {
			found.push({ where: `${command.command}(${name})`, name, field });
			walk(`${command.command}(${name})`, field.fieldType);
		}
	}
	return found;
}

const DEFINITIONS = schemaDefinitions();
const FIELDS = new Set(DEFINITIONS.map((definition) => definition.name));
const ARGUMENTS = manifestArguments();
const ARGUMENT_NAMES = new Set(ARGUMENTS.map((argument) => argument.name));
const SYSTEM_FIELDS = ["_creationTime"];

/** Known collisions: a definition whose validator differs from its name's kind, allowed for a stated reason. Keyed by `where`. */
const ALLOWED_COLLISIONS: Readonly<Record<string, string>> = {
	"buildDaily.day": "a site day key (a date string), not a weekday",
	"occupancyDays.day": "a site day key (a date string), not a weekday",
	"occupancyEvents.eventId":
		"a door-feed delta id (a string), not a record id",
	"notifications.kind":
		"a free string so rows outlive a removed kind, not an enum",
	"perks.validUntil":
		"an inclusive Zurich date string, not epoch milliseconds (kept as date)",
	"personEvents.before":
		"a field edit's old value (any type), not an instant",
	"activityLog.details.before":
		"a field edit's old value (a scalar), not an instant",
	"tvSlides.position":
		"a slot index in the TV rotation (a number), not the door position enum",
	"viewDaily.day": "a site day key (a date string), not a weekday",
	"viewHits.day": "a site day key (a date string), not a weekday",
	"viewSalts.day": "a site day key (a date string), not a weekday",
};

/** Enum fields with no label set: they print their stored word. Each names its reason. Keyed by field name. */
const UNLABELLED_ENUM_FIELDS: Readonly<Record<string, string>> = {
	actor: "no label set yet",
	actuation: "no label set yet",
	day: "no label set yet (a weekday)",
	eventKind: "no label set yet",
	formerOf: "no label set yet",
	formerReason: "no label set yet",
	kind: "four enums share the name (activity, suggestion, TV slide, personal event): no label set yet",
	operation: "no label set yet",
	override: "no label set yet",
	position: "no label set yet",
	provenance: "no label set yet",
	purpose: "no label set yet",
	signedVariants: "no label set yet",
	state: "no label set yet",
	suggestionKind: "no label set yet",
	transition: "no label set yet",
	trigger: "no label set yet",
	tvStatus: "no label set yet",
	variant: "no label set yet",
	via: "no label set yet",
};

/** Definitions of a labelled enum field whose values have no label, with the reason. Keyed by `where`. */
const UNLABELLED_LABELLED_DEFINITIONS: Readonly<Record<string, string>> = {
	"cliApprovals.items[].status":
		"approval line states (open, used): no label set yet",
};

/** The stored values of an enum validator, through arrays and nullable unions. Undefined for a non-enum. */
function enumValuesOf(fieldType: FieldType): string[] | undefined {
	if (fieldType.type === "array")
		return enumValuesOf(fieldType.value as FieldType);
	if (fieldType.type !== "union") return undefined;
	const literals = (fieldType.value as FieldType[]).filter(
		(member) => member.type === "literal"
	);
	return literals.length === 0
		? undefined
		: literals.map((member) => String(member.value));
}

/** Suffixes whose definitions must carry a given validator type and kind. */
const SHAPE_RULES: { kind: FieldKind; suffix: RegExp; type: string }[] = [
	{ kind: "time", suffix: /(At|Until|Since)$/, type: "number" },
	{ kind: "date", suffix: /Date$/, type: "number" },
	{ kind: "zoned", suffix: /Local$/, type: "string" },
];

function literalUnion(fieldType: FieldType): boolean {
	if (fieldType.type === "literal") return true;
	return (
		fieldType.type === "union" &&
		(fieldType.value as FieldType[]).every(
			(member) => member.type === "literal"
		)
	);
}

/** A string, or a string the caller may clear with null (`clearable(v.string())` in a manifest argument). */
function isStringOrCleared(fieldType: FieldType): boolean {
	if (fieldType.type === "string") return true;
	const members =
		fieldType.type === "union" ? (fieldType.value as FieldType[]) : [];
	return (
		members.some((member) => member.type === "string") &&
		members.every(
			(member) => member.type === "string" || member.type === "null"
		)
	);
}

/** The table an id type names, or a list of ids names; null for any other type. */
function idTableOf(fieldType: FieldType): string | null {
	if (fieldType.type === "id") return fieldType.tableName ?? null;
	if (fieldType.type === "array")
		return idTableOf(fieldType.value as FieldType);
	return null;
}

/** Whether a definition's validator fits the kind the map gives its name. */
function fits(kind: FieldKind, fieldType: FieldType): boolean {
	switch (kind) {
		case "time":
		case "date":
			return fieldType.type === "number";
		case "zoned":
			return fieldType.type === "string";
		case "enum":
			return (
				literalUnion(fieldType) ||
				(fieldType.type === "array" &&
					literalUnion(fieldType.value as FieldType))
			);
		case "person":
			return idTableOf(fieldType) === "people";
		case "id":
			return idTableOf(fieldType) !== null;
		case "hidden":
			return true;
	}
}

describe("field presentation map", () => {
	it("names each field under one kind only", () => {
		const names = Object.values(FIELD_GROUPS).flat();
		expect(new Set(names).size).toBe(names.length);
	});

	it("names only fields the schema, the system or a manifest argument declares", () => {
		const stale = Object.keys(FIELD_PRESENTATION).filter(
			(name) =>
				!FIELDS.has(name) &&
				!ARGUMENT_NAMES.has(name) &&
				!SYSTEM_FIELDS.includes(name)
		);
		expect(stale).toEqual([]);
	});

	it("gives every id field a person, id or hidden kind", () => {
		const unmapped = DEFINITIONS.filter(
			({ field }) => idTableOf(field.fieldType) !== null
		)
			.map(({ name }) => name)
			.filter(
				(name) =>
					!["person", "id", "hidden"].includes(
						FIELD_PRESENTATION[name] ?? ""
					)
			);
		expect(unmapped).toEqual([]);
	});

	it.each(SHAPE_RULES)(
		"gives every $kind-shaped schema field its kind",
		({ kind, suffix }) => {
			// A *Until name mapped as a date is a date, not an instant (`validUntil`).
			const unmapped = DEFINITIONS.filter(({ name }) => suffix.test(name))
				.map(({ name }) => name)
				.filter((name) => FIELD_PRESENTATION[name] !== kind)
				.filter(
					(name) =>
						!(
							kind === "time" &&
							FIELD_PRESENTATION[name] === "date"
						)
				);
			expect(unmapped).toEqual([]);
		}
	);

	it("checks every definition of a name against its kind, not only the first", () => {
		const misfits: string[] = [];
		for (const { where, name, field } of DEFINITIONS) {
			if (Object.hasOwn(ALLOWED_COLLISIONS, where)) continue;
			const mapped = Object.hasOwn(FIELD_PRESENTATION, name)
				? FIELD_PRESENTATION[name]
				: undefined;
			if (mapped !== undefined && !fits(mapped, field.fieldType))
				misfits.push(
					`${where} is ${field.fieldType.type}, mapped ${mapped}`
				);
			for (const rule of SHAPE_RULES)
				if (rule.suffix.test(name) && !fits(rule.kind, field.fieldType))
					misfits.push(
						`${where} is ${field.fieldType.type}, needs ${rule.type} for ${rule.kind}`
					);
		}
		expect(misfits).toEqual([]);
	});

	it("gives every *Local manifest argument the zoned kind", () => {
		const misfits = ARGUMENTS.filter(({ name }) => name.endsWith("Local"))
			.filter(
				({ name, field }) =>
					FIELD_PRESENTATION[name] !== "zoned" ||
					!isStringOrCleared(field.fieldType)
			)
			.map(({ where }) => where);
		expect(misfits).toEqual([]);
	});

	it("lists only collisions that still exist", () => {
		const live = new Set(DEFINITIONS.map(({ where }) => where));
		const stale = Object.keys(ALLOWED_COLLISIONS).filter(
			(where) => !live.has(where)
		);
		expect(stale).toEqual([]);
	});

	it("gives every labelled enum field a label for each stored value", () => {
		const unlabelled: string[] = [];
		for (const { where, name, field } of DEFINITIONS) {
			if (
				FIELD_PRESENTATION[name] !== "enum" ||
				fieldLabelsOf(name) === undefined ||
				Object.hasOwn(UNLABELLED_LABELLED_DEFINITIONS, where)
			)
				continue;
			const values = enumValuesOf(field.fieldType) ?? [];
			const labels = fieldLabelsOf(name) ?? {};
			for (const value of values)
				if (!Object.hasOwn(labels, value))
					unlabelled.push(`${where}: ${value}`);
		}
		expect(unlabelled).toEqual([]);
	});

	it("lists every enum field with no label set, and only those, with a reason", () => {
		const enumNames = new Set(FIELD_GROUPS.enum);
		const withoutLabels = [...enumNames]
			.filter((name) => fieldLabelsOf(name) === undefined)
			.sort();
		expect(withoutLabels).toEqual(
			Object.keys(UNLABELLED_ENUM_FIELDS).sort()
		);
		expect(
			Object.keys(UNLABELLED_ENUM_FIELDS).every((name) =>
				enumNames.has(name)
			)
		).toBe(true);
	});

	it("maps the time-suffixed fields the CLI used to find by name", () => {
		expect(FIELD_PRESENTATION._creationTime).toBe("time");
		expect(FIELD_PRESENTATION.stageSince).toBe("time");
		expect(FIELD_PRESENTATION.at).toBe("time");
	});
});
