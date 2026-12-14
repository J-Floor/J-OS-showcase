// The pure half of the CLI manifest: reads the `.viaCli()` annotations and builds
// the manifest from them. It must not import `manifest.generated.ts`: the
// generator (`scripts/cliManifest.ts`) runs this code to write that file, so a
// stale or missing generated file must not block regenerating it.

import { invariant } from "@j-os/result";

import {
	APPROVAL_ID_ARG,
	APPROVAL_TAG_MEANING,
	type CliSpec,
} from "../lib/cliSpec.ts";
import { enumLabelsOf, fieldLabelsOf } from "../lib/enumLabels.ts";
import { FIELD_PRESENTATION } from "../lib/fieldPresentation.ts";
import { SITE_TIMEZONE } from "../lib/time.ts";

import type {
	FieldPresentation,
	Manifest,
	ManifestCommand,
} from "./manifestTypes.ts";
import { CLI_MODULES } from "./modules.ts";
import {
	ENTITY_KEY_FIELDS,
	RESOLVE_TABLE_INFO,
	RESOLVE_TABLES,
} from "./resolveTables.ts";

/** The oldest CLI that can read this manifest. Bump it when the manifest shape
 *  changes in a way an older CLI would misread. */
export const MIN_CLI_VERSION = "0.2.0";

/** Command ids starting with this are CLI plumbing: callable, but left out of
 *  the manifest's `commands`. */
const PLUMBING_PREFIX = "_";

const COMMAND_SEPARATOR = ".";
const VERSION_LENGTH = 12;
const HEX_RADIX = 16;
const BYTE_HEX_WIDTH = 2;

/** An args validator field's type as `exportArgs()` gives it. */
export type FieldType = {
	type?: unknown;
	tableName?: unknown;
	value?: unknown;
	/** A literal member's enum label, set by the manifest build. */
	label?: unknown;
};
type ArgumentField = { fieldType?: FieldType; [key: string]: unknown };

/** The table an id validator names, or null when the type is not an id. */
export function idTableOf(fieldType: FieldType | undefined): string | null {
	if (fieldType?.type !== "id" || typeof fieldType.tableName !== "string")
		return null;
	return fieldType.tableName;
}

/** The table a scalar id validator names, through a nullable union (`id | null`); null for any other type. */
export function scalarIdTableOf(
	fieldType: FieldType | undefined
): string | null {
	if (fieldType?.type !== "union") return idTableOf(fieldType);
	const present = (fieldType.value as FieldType[]).filter(
		(member) => member.type !== "null"
	);
	return present.length === 1 ? idTableOf(present[0]) : null;
}

/** The element type of an array validator, or the type itself when it is not an array. */
export function elementOf(
	fieldType: FieldType | undefined
): FieldType | undefined {
	return fieldType?.type === "array"
		? (fieldType.value as FieldType)
		: fieldType;
}

/** One annotated function, including plumbing commands. */
export type AgentEntry = {
	spec: CliSpec;
	kind: ManifestCommand["kind"];
	functionPath: string;
	args: unknown;
};

type RegisteredFunction = {
	isQuery?: true;
	isMutation?: true;
	isAction?: true;
	exportArgs: () => string;
	cliSpec?: CliSpec;
};

/** The module a command belongs to: `"perks.decide"` is `"perks"`. */
export function moduleOf(commandId: string): string {
	return commandId.split(COMMAND_SEPARATOR)[0] ?? commandId;
}

/** Reads every annotated function out of a set of modules. `modules` maps a
 *  path relative to `convex/` (`"perks.ts"`) to that module's exports. */
export function cliEntries(
	modules: Record<string, Record<string, unknown>>
): AgentEntry[] {
	const entries: AgentEntry[] = [];
	for (const [file, exports] of Object.entries(modules)) {
		const modulePath = file.replace(/\.ts$/, "");
		for (const [exportName, value] of Object.entries(exports)) {
			if (typeof value !== "function") continue;
			const function_ = value as unknown as RegisteredFunction;
			if (function_.cliSpec === undefined) continue;
			entries.push({
				spec: function_.cliSpec,
				kind: registeredKind(function_),
				functionPath: `${modulePath}:${exportName}`,
				args: JSON.parse(function_.exportArgs()),
			});
		}
	}
	return entries;
}

function registeredKind(
	function_: RegisteredFunction
): ManifestCommand["kind"] {
	if (function_.isQuery) return "query";
	if (function_.isMutation) return "mutation";
	return "action";
}

async function sha256Hex(text: string): Promise<string> {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(text)
	);
	return [...new Uint8Array(digest)]
		.map((byte) => byte.toString(HEX_RADIX).padStart(BYTE_HEX_WIDTH, "0"))
		.join("");
}

/** The manifest version: the first hex characters of a hash over the modules, the published commands, the
 *  field presentation (labels included) and the site's zone, so it changes when any of them changes. */
export async function manifestVersion(parts: {
	modules: Manifest["modules"];
	commands: readonly ManifestCommand[];
	fields: Readonly<Record<string, FieldPresentation>>;
	approvalTags: Readonly<Record<string, string>>;
	siteTimeZone: string;
}): Promise<string> {
	const digest = await sha256Hex(JSON.stringify(parts));
	return digest.slice(0, VERSION_LENGTH);
}

function byCommandId(left: AgentEntry, right: AgentEntry): number {
	const leftId = left.spec.command;
	const rightId = right.spec.command;
	if (leftId === rightId) return 0;
	return leftId < rightId ? -1 : 1;
}

/** The args a caller sees: the approval id is the builder's own arg, a row id
 *  the CLI sends back after approval, so it is left out of the manifest. */
function callerArgs(args: unknown): unknown {
	const schema = args as { value?: Record<string, unknown> };
	if (schema.value === undefined) return args;
	return {
		...schema,
		value: Object.fromEntries(
			Object.entries(schema.value).filter(
				([name]) => name !== APPROVAL_ID_ARG
			)
		),
	};
}

/** Whether a validator is an id of a table a name can resolve in. */
function isResolvableId(type: FieldType | undefined): boolean {
	const table = idTableOf(type);
	return (
		table !== null && (RESOLVE_TABLES as readonly string[]).includes(table)
	);
}

/** The type a name resolves to through an array or a nullable union: `string | null`
 *  or `Id[]` both reach the id inside. Undefined for any other shape. */
function resolvableTargetOf(
	fieldType: FieldType | undefined
): FieldType | undefined {
	const element = elementOf(fieldType);
	const members =
		element?.type === "union" ? (element.value as FieldType[]) : [];
	const nonNull = members.filter((member) => member.type !== "null");
	return members.length === 2 && nonNull.length === 1 ? nonNull[0] : element;
}

/** Marks a validator (an arg, or a field of an object or union member) `resolvable`
 *  when a name resolves to its id, and marks every field nested in its type. A string
 *  field named in ENTITY_KEY_FIELDS is `entityKey`: a name after its table resolves. */
function markValidator(field: ArgumentField, name: string): ArgumentField {
	const isResolvable = isResolvableId(resolvableTargetOf(field.fieldType));
	const keyTables = Object.hasOwn(ENTITY_KEY_FIELDS, name)
		? ENTITY_KEY_FIELDS[name]
		: undefined;
	const isEntityKey =
		keyTables !== undefined && field.fieldType?.type === "string";
	return {
		...field,
		...(field.fieldType !== undefined && {
			fieldType: markType(field.fieldType),
		}),
		...(isResolvable && { resolvable: true }),
		...(isEntityKey && { entityKey: keyTables }),
	};
}

/** A union of literals with each member's label, from the enum's label set. A literal union with no
 *  label set fails the build: the set goes in `enumLabels.ts`. */
function labelLiterals(fieldType: FieldType): FieldType {
	const members = fieldType.value as FieldType[];
	const values = members.map((member) => String(member.value));
	const labels = enumLabelsOf(values);
	invariant(
		labels !== undefined,
		`enum ${values.join("|")} has no labels: add its set to apps/web/convex/lib/enumLabels.ts`
	);
	return {
		...fieldType,
		value: members.map((member) => {
			const key = String(member.value);
			invariant(
				Object.hasOwn(labels, key),
				`enum ${values.join("|")}: ${key} has no label`
			);
			return { ...member, label: labels[key] };
		}),
	};
}

/** Whether a union's members are all literals. */
function isLiteralUnion(fieldType: FieldType): boolean {
	const members = fieldType.value as FieldType[];
	return (
		members.length > 0 &&
		members.every((member) => member.type === "literal")
	);
}

/** A type with every nested field marked: through arrays, nullable and other unions, and objects. */
function markType(fieldType: FieldType): FieldType {
	if (fieldType.type === "array")
		return { ...fieldType, value: markType(fieldType.value as FieldType) };
	if (fieldType.type === "union") {
		if (isLiteralUnion(fieldType)) return labelLiterals(fieldType);
		return {
			...fieldType,
			value: (fieldType.value as FieldType[]).map((member) =>
				markType(member)
			),
		};
	}
	if (fieldType.type === "object")
		return {
			...fieldType,
			value: Object.fromEntries(
				Object.entries(
					fieldType.value as Record<string, ArgumentField>
				).map(([name, field]) => [name, markValidator(field, name)])
			),
		};
	return fieldType;
}

function markResolvableArgs(args: unknown): unknown {
	const schema = args as { value?: Record<string, ArgumentField> };
	if (schema.value === undefined) return args;
	return {
		...schema,
		value: Object.fromEntries(
			Object.entries(schema.value).map(([name, field]) => [
				name,
				markValidator(field, name),
			])
		),
	};
}

/** Every named field with its kind, and the labels of an enum field that has a label set. */
function fieldPresentationMap(): Record<string, FieldPresentation> {
	return Object.fromEntries(
		Object.entries(FIELD_PRESENTATION).map(([name, kind]) => {
			const labels = kind === "enum" ? fieldLabelsOf(name) : undefined;
			return [name, labels === undefined ? { kind } : { kind, labels }];
		})
	);
}

/** The manifest for a set of entries. Plumbing commands are left out. */
export async function buildManifest(
	entries: readonly AgentEntry[]
): Promise<Manifest> {
	const modules = [...CLI_MODULES];
	const commands: ManifestCommand[] = entries
		.filter((entry) => !entry.spec.command.startsWith(PLUMBING_PREFIX))
		.sort(byCommandId)
		.map((entry) => ({
			...entry.spec,
			module: moduleOf(entry.spec.command),
			kind: entry.kind,
			functionPath: entry.functionPath,
			args: markResolvableArgs(callerArgs(entry.args)),
		}));
	const fields = fieldPresentationMap();
	const approvalTags = { ...APPROVAL_TAG_MEANING };
	const siteTimeZone = SITE_TIMEZONE;
	return {
		version: await manifestVersion({
			modules,
			commands,
			fields,
			approvalTags,
			siteTimeZone,
		}),
		minCliVersion: MIN_CLI_VERSION,
		modules,
		commands,
		tables: RESOLVE_TABLE_INFO,
		siteTimeZone,
		fields,
		approvalTags,
	};
}
