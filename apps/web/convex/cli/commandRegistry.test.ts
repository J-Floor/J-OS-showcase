import { describe, expect, it } from "vitest";

import { needsApproval } from "../lib/cliSpec.ts";

import { commandEntry, idArgumentNamesOf } from "./commandRegistry.ts";
import { manifest } from "./manifest.generated.ts";
import { scalarIdTableOf } from "./manifestBuild.ts";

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
		// A system table (`_storage`) is not a record: its id is no id arg (commandRegistry.ts).
		if (
			type?.type === "id" &&
			type.tableName &&
			!type.tableName.startsWith("_")
		)
			tables[name] = type.tableName;
		// A nullable id (`id | null`) is an id arg too, unless it names a system table (`_storage`).
		const member = type?.type === "union" ? nullableIdOf(type) : undefined;
		if (
			member?.tableName !== undefined &&
			!member.tableName.startsWith("_")
		)
			tables[name] = member.tableName;
		if (
			type?.type === "array" &&
			type.value?.type === "id" &&
			type.value.tableName
		)
			tables[name] = type.value.tableName;
	}
	return tables;
}

/** The one id member of a union that is an id or null, else undefined. */
function nullableIdOf(
	type: ExportedArgument["fieldType"]
): { tableName?: string } | undefined {
	const members = (type?.value ?? []) as {
		type?: string;
		tableName?: string;
	}[];
	const present = members.filter((member) => member.type !== "null");
	return members.length === 2 &&
		present.length === 1 &&
		present[0]?.type === "id"
		? present[0]
		: undefined;
}

describe("approval command id args", () => {
	it("names the table of a nullable id arg, set or null", () => {
		const entry = commandEntry("guests.set-host");
		expect(entry?.idArgs?.hostedById).toBe("people");
		expect(
			scalarIdTableOf({
				type: "union",
				value: [{ type: "id", tableName: "people" }, { type: "null" }],
			})
		).toBe("people");
		expect(
			scalarIdTableOf({
				type: "union",
				value: [{ type: "string" }, { type: "null" }],
			})
		).toBeNull();
	});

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
