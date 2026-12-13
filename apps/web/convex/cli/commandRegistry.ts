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
	type FieldType,
	type ManifestCommand,
} from "./manifestBuild.ts";

/** The table each id arg names, by arg name. */
export type IdArgumentTables = Readonly<Record<string, TableNames>>;

export type ApprovalCommand = {
	spec: CliSpec;
	/** Id args and the table each one names, so a label can show the name. */
	idArgs?: IdArgumentTables;
	/** Array-of-id args and the table their elements name. */
	idListArgs?: IdArgumentTables;
};

export type CommandLookup = (command: string) => ApprovalCommand | undefined;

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
		const scalar = idTableOf(type);
		if (scalar !== null) {
			idArgs[name] = scalar as TableNames;
			continue;
		}
		if (type?.type !== "array") continue;
		const element = idTableOf(elementOf(type));
		if (element !== null) idListArgs[name] = element as TableNames;
	}
	return { idArgs, idListArgs };
}

/** A manifest entry as the approval lookup reads it: the command is its own
 *  spec (a ManifestCommand extends CliSpec), and its id args name the tables. */
function approvalCommandOf(command: ManifestCommand): ApprovalCommand {
	return { spec: command, ...idArgsOf(command.args) };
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
