import type { TableNames } from "../_generated/dataModel";
// The commands a CLI call may ask a board member to approve, read from the
// generated manifest. `cli/approvals.ts` reads it through `commandEntry`, and
// its request handler takes the lookup as an argument so tests can pass their own.
import {
	APPROVAL_ID_ARG,
	type CliSpec,
	needsApproval,
} from "../lib/cliSpec.ts";

import { manifest } from "./manifest.generated.ts";
import {
	elementOf,
	idTableOf,
	scalarIdTableOf,
	type FieldType,
} from "./manifestBuild.ts";
import type { ManifestCommand } from "./manifestTypes.ts";

/** The table each id arg names, by arg name. */
export type IdArgumentTables = Readonly<Record<string, TableNames>>;

export type ApprovalCommand = {
	spec: CliSpec;
	/** Id args and the table each one names, so a label can show the name. */
	idArgs?: IdArgumentTables;
	/** Array-of-id args and the table their elements name. */
	idListArgs?: IdArgumentTables;
	/** Each arg's validator as the manifest gives it, with enum labels: a held line reads its labels here. */
	fields: Readonly<Record<string, FieldType | undefined>>;
	/** The arg that names a record a list of this entity shows (its row's label), when a list declares one. A
	 *  create's approval reads its record's label from this arg. */
	rowLabel?: string | undefined;
};

export type CommandLookup = (command: string) => ApprovalCommand | undefined;

/** A system table (`_storage`) is not a J-OS record: its id reads as the raw id, so it is no id arg. */
function isRecordTable(table: string): boolean {
	return !table.startsWith("_");
}

/** The id args and the array-of-id args of a manifest entry, each with the table
 *  its id names, read from the entry's args JSON. */
function idArgsOf(args: unknown): {
	idArgs: IdArgumentTables;
	idListArgs: IdArgumentTables;
} {
	const fields =
		(args as { value?: Record<string, { fieldType?: FieldType }> }).value ??
		{};
	const idArgs: Record<string, TableNames> = {};
	const idListArgs: Record<string, TableNames> = {};
	for (const [name, field] of Object.entries(fields)) {
		if (name === APPROVAL_ID_ARG) continue;
		const type = field.fieldType;
		const scalar = scalarIdTableOf(type);
		if (scalar !== null) {
			if (isRecordTable(scalar)) idArgs[name] = scalar as TableNames;
			continue;
		}
		if (type?.type !== "array") continue;
		const element = idTableOf(elementOf(type));
		if (element !== null && isRecordTable(element))
			idListArgs[name] = element as TableNames;
	}
	return { idArgs, idListArgs };
}

/** Each entity's row label, from the first list command that declares a row for it. */
const ROW_LABEL_BY_ENTITY: ReadonlyMap<string, string> = (() => {
	const labels = new Map<string, string>();
	for (const command of manifest.commands)
		if (command.row !== undefined && !labels.has(command.entity))
			labels.set(command.entity, command.row.label);
	return labels;
})();

/** A manifest entry as the approval lookup reads it: the command is its own
 *  spec (a ManifestCommand extends CliSpec), and its id args name the tables. */
function approvalCommandOf(command: ManifestCommand): ApprovalCommand {
	return {
		spec: command,
		...idArgsOf(command.args),
		fields: fieldsOf(command.args),
		rowLabel: ROW_LABEL_BY_ENTITY.get(command.entity),
	};
}

/** The validator of each arg of a manifest entry, by name. */
function fieldsOf(args: unknown): Record<string, FieldType | undefined> {
	const fields =
		(args as { value?: Record<string, { fieldType?: FieldType }> }).value ??
		{};
	return Object.fromEntries(
		Object.entries(fields).map(([name, field]) => [name, field.fieldType])
	);
}

/** Every arg name that carries an id, scalar or list. */
export function idArgumentNamesOf(
	entry: ApprovalCommand | undefined
): string[] {
	return [
		...Object.keys(entry?.idArgs ?? {}),
		...Object.keys(entry?.idListArgs ?? {}),
	];
}

/** The commands with an approval, by id. Built once from the manifest. */
const APPROVAL_COMMANDS: ReadonlyMap<string, ApprovalCommand> = new Map(
	manifest.commands
		.filter((command) => needsApproval(command))
		.map((command) => [command.command, approvalCommandOf(command)])
);

export function commandEntry(command: string): ApprovalCommand | undefined {
	return APPROVAL_COMMANDS.get(command);
}
