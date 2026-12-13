// The pure half of the CLI manifest: reads the `.viaCli()` annotations and builds
// the manifest from them. It must not import `manifest.generated.ts`: the
// generator (`scripts/cliManifest.ts`) runs this code to write that file, so a
// stale or missing generated file must not block regenerating it.

import { APPROVAL_ID_ARG, type CliSpec } from "../lib/cliSpec.ts";

import { CLI_MODULES, type CliModule } from "./modules.ts";
import {
	RESOLVE_LIST_COMMANDS,
	RESOLVE_TABLES,
	type ResolveTable,
} from "./resolveTables.ts";

/** The oldest CLI that can read this manifest. Bump it when the manifest shape
 *  changes in a way an older CLI would misread. */
export const MIN_CLI_VERSION = "0.1.0";

/** Command ids starting with this are CLI plumbing: callable, but left out of
 *  the manifest's `commands`. */
const PLUMBING_PREFIX = "_";

const COMMAND_SEPARATOR = ".";
const VERSION_LENGTH = 12;
const HEX_RADIX = 16;
const BYTE_HEX_WIDTH = 2;

export type ManifestCommand = CliSpec & {
	module: string;
	kind: "query" | "mutation" | "action";
	/** `"perks:decideRequest"`, the address ConvexHttpClient calls. */
	functionPath: string;
	/** The function's args validator, as `exportArgs()` gives it. */
	args: unknown;
};

export type Manifest = {
	version: string;
	minCliVersion: string;
	modules: CliModule[];
	commands: ManifestCommand[];
	/** The list commands per resolve table: a name that matched nothing points at them. */
	listCommands: Record<ResolveTable, string[]>;
};

/** An args validator field's type as `exportArgs()` gives it. */
export type FieldType = {
	type?: unknown;
	tableName?: unknown;
	value?: unknown;
};
type ArgumentField = { fieldType?: FieldType; [key: string]: unknown };

/** The table an id validator names, or null when the type is not an id. */
export function idTableOf(fieldType: FieldType | undefined): string | null {
	if (fieldType?.type !== "id" || typeof fieldType.tableName !== "string")
		return null;
	return fieldType.tableName;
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

/** The manifest version: the first hex characters of a hash over the modules
 *  and the published commands, so it changes when either one changes. */
export async function manifestVersion(parts: {
	modules: readonly CliModule[];
	commands: readonly ManifestCommand[];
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

/** Marks each id arg (scalar or array) a name can resolve in, `resolvable: true`,
 *  so the CLI looks up only those by name. */
function markResolvable(field: ArgumentField): ArgumentField {
	return isResolvableId(elementOf(field.fieldType))
		? { ...field, resolvable: true }
		: field;
}

function markResolvableArgs(args: unknown): unknown {
	const schema = args as { value?: Record<string, ArgumentField> };
	if (schema.value === undefined) return args;
	return {
		...schema,
		value: Object.fromEntries(
			Object.entries(schema.value).map(([name, field]) => [
				name,
				markResolvable(field),
			])
		),
	};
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
	return {
		version: await manifestVersion({ modules, commands }),
		minCliVersion: MIN_CLI_VERSION,
		modules,
		commands,
		listCommands: RESOLVE_LIST_COMMANDS,
	};
}
