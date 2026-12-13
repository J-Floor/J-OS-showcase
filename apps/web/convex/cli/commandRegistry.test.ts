import { describe, expect, it } from "vitest";

import { needsApproval } from "../lib/cliSpec.ts";

import { commandEntry, idArgumentNamesOf } from "./commandRegistry.ts";
import { manifest } from "./manifest.generated.ts";

type ExportedArgument = {
	fieldType?: {
		type?: string;
		tableName?: string;
		value?: { type?: string; tableName?: string };
	};
};

/** The id-bearing args of a command as its validator states them: a scalar id,
 *  or an array of ids, mapped to the table each names. */
function expectedIdTables(args: unknown): Record<string, string> {
	const fields =
		(args as { value?: Record<string, ExportedArgument> }).value ?? {};
	const tables: Record<string, string> = {};
	for (const [name, field] of Object.entries(fields)) {
		if (name === "approvalId") continue;
		const type = field.fieldType;
		if (type?.type === "id" && type.tableName)
			tables[name] = type.tableName;
		if (
			type?.type === "array" &&
			type.value?.type === "id" &&
			type.value.tableName
		)
			tables[name] = type.value.tableName;
	}
	return tables;
}

describe("approval command id args", () => {
	const approvalCommands = manifest.commands.filter((command) =>
		needsApproval(command)
	);

	it("covers at least one command with an id list arg", () => {
		expect(approvalCommands.length).toBeGreaterThan(0);
		expect(commandEntry("people.transition-many")?.idListArgs).toEqual({
			personIds: "people",
		});
	});

	it.each(approvalCommands.map((command) => [command.command]))(
		"%s names a table for every id arg, scalar or list",
		(name) => {
			const command = manifest.commands.find(
				(candidate) => candidate.command === name
			);
			const entry = commandEntry(name);
			expect(command).toBeDefined();
			expect(entry).toBeDefined();
			const tables = { ...entry?.idArgs, ...entry?.idListArgs };
			expect(tables).toEqual(expectedIdTables(command?.args));
			expect(idArgumentNamesOf(entry).sort()).toEqual(
				Object.keys(expectedIdTables(command?.args)).sort()
			);
		}
	);
});
