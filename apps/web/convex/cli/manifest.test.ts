import { convexTest, type TestConvex } from "convex-test";
import { anyApi } from "convex/server";
import { describe, expect, it } from "vitest";

import schema from "../schema.ts";

import { manifest as committed } from "./manifest.generated.ts";
import {
	cliEntries,
	buildManifest,
	manifestVersion,
	moduleOf,
} from "./manifestBuild.ts";
import { CLI_MODULES } from "./modules.ts";
import { ENTITY_KEY_TABLES, RESOLVE_TABLES } from "./resolveTables.ts";

// `approval` holds the approval commands for held writes; its only commands
// are CLI plumbing ("_"-prefixed), which the manifest leaves out.
const MODULES_WITHOUT_COMMANDS = ["approval"];

const PREFIX = "../";
// Keep in step with the skip list in apps/web/scripts/cliManifest.ts. Static
// globs are needed here: Vite resolves them at build time.
const convexModules = Object.fromEntries(
	Object.entries(
		import.meta.glob<Record<string, unknown>>(
			[
				"../**/*.ts",
				"!../**/*.test.ts",
				"!../**/*.config.ts",
				"!../_generated/**",
				"!../schema.ts",
				"!../cli/manifest.ts",
				"!../cli/manifest.generated.ts",
			],
			{ eager: true }
		)
	).map(([file, exports]) => [file.slice(PREFIX.length), exports])
);

const entries = cliEntries(convexModules);
const moduleIds = new Set(CLI_MODULES.map((module) => module.id));
const commandIds = entries.map((entry) => entry.spec.command);
const publishedIds = new Set(
	committed.commands.map((command) => command.command)
);

describe("cli manifest", () => {
	it("regenerating from the annotations equals the committed manifest", async () => {
		expect(await buildManifest(entries)).toEqual(committed);
	});

	it("version is the hash of the modules and commands", async () => {
		expect(committed.version).toBe(
			await manifestVersion({
				modules: committed.modules,
				commands: committed.commands,
				fields: committed.fields,
				approvalTags: committed.approvalTags,
				siteTimeZone: committed.siteTimeZone,
			})
		);
	});

	it("carries the site's zone, and the labels of a result field's stored values", () => {
		expect(committed.siteTimeZone).toBe("Europe/Zurich");
		expect(committed.fields.status).toMatchObject({
			kind: "enum",
			labels: { in_progress: "In progress", pending: "Pending" },
		});
		expect(committed.fields.dueDate).toEqual({ kind: "date" });
	});

	it("version changes when a module's text changes", async () => {
		const [first, ...rest] = committed.modules;
		const edited = [
			{ ...first, whenToUse: `${first.whenToUse} ` },
			...rest,
		];
		expect(
			await manifestVersion({
				modules: edited,
				commands: committed.commands,
				fields: committed.fields,
				approvalTags: committed.approvalTags,
				siteTimeZone: committed.siteTimeZone,
			})
		).not.toBe(committed.version);
	});

	it("every command id is unique", () => {
		expect(new Set(commandIds).size).toBe(commandIds.length);
	});

	it("every command's module exists in CLI_MODULES", () => {
		for (const entry of entries) {
			if (entry.spec.command.startsWith("_")) continue;
			expect(
				moduleIds.has(moduleOf(entry.spec.command)),
				entry.spec.command
			).toBe(true);
		}
	});

	it("every mutation and action declares its approval (empty allowed)", () => {
		for (const entry of entries) {
			if (entry.kind === "query") continue;
			expect(entry.spec.approval, entry.spec.command).toBeDefined();
		}
	});

	it.skipIf(committed.commands.length === 0)(
		"every module has at least one command",
		() => {
			for (const id of moduleIds) {
				if (MODULES_WITHOUT_COMMANDS.includes(id)) continue;
				expect(
					committed.commands.some((command) => command.module === id),
					id
				).toBe(true);
			}
		}
	);

	it("every table an entity key may name is a schema table, never people", () => {
		const tables = Object.keys(schema.tables);
		for (const table of ENTITY_KEY_TABLES) {
			expect(tables, table).toContain(table);
			expect(table, table).not.toBe("people");
		}
	});

	it("every command that deletes names its module's list command as next", () => {
		for (const command of committed.commands) {
			if (!command.approval?.includes("delete")) continue;
			const lists = committed.commands
				.filter(
					(item) =>
						item.module === command.module && item.row !== undefined
				)
				.map((item) => item.command);
			expect(
				(command.next ?? []).some((id) => lists.includes(id)),
				command.command
			).toBe(true);
		}
	});

	it.skipIf(committed.commands.length === 0)("every next id exists", () => {
		for (const command of committed.commands) {
			const nextIds = command.next ?? [];
			for (const next of nextIds) {
				expect(
					publishedIds.has(next),
					`${command.command} -> ${next}`
				).toBe(true);
			}
		}
	});
});

// convex-test wants module paths from convex/. The glob from this folder
// reaches the rest of convex/ as "../x.ts" and this folder as "./x.ts".
const convexModulesForBackend = {
	...Object.fromEntries(
		Object.entries(import.meta.glob("../**/*.*s")).map(([path, load]) => [
			path.replace(/^\.\.\//, "./"),
			load,
		])
	),
	...Object.fromEntries(
		Object.entries(import.meta.glob("./*.*s")).map(([path, load]) => [
			path.replace(/^\.\//, "./cli/"),
			load,
		])
	),
};

async function seedPerson(backend: TestConvex<typeof schema>, email: string) {
	await backend.run((context) =>
		context.db.insert("people", {
			email,
			firstName: "Test",
			lastName: "Person",
			tier: "member",
			stage: "active",
			stageSince: Date.now(),
		})
	);
}

describe("cli.manifest query", () => {
	it("gives the command list to a signed-out caller, so help works before sign-in", async () => {
		const backend = convexTest(schema, convexModulesForBackend);
		expect(await backend.query(anyApi.cli.manifest.manifest, {})).toEqual(
			committed
		);
	});

	it("gives the manifest to a CLI caller", async () => {
		const backend = convexTest(schema, convexModulesForBackend);
		await seedPerson(backend, "member@example.com");
		const asCli = backend.withIdentity({
			email: "member@example.com",
			client: "cli",
		});
		expect(await asCli.query(anyApi.cli.manifest.manifest, {})).toEqual(
			committed
		);
	});
});

// The commands that return a list (an array, or an object holding one), so the CLI prints them as rows.
// A command that returns one record carries no row. Keep in step with the handlers: a new list command
// goes here with its `row`, and a command that stops returning a list loses both.
const LIST_COMMANDS = [
	"applications.list",
	"events.list",
	"events.list-attendees",
	"guests.list",
	"guests.list-hosts",
	"inventory.list-categories",
	"inventory.list-item-types",
	"inventory.list-item-types-by-category",
	"inventory.list-items",
	"inventory.list-items-by-type",
	"log.history",
	"log.search",
	"notifications.list-before",
	"notifications.list-since",
	"notifications.prefs",
	"people.attended-events",
	"people.list-board-contacts",
	"people.list-board-level",
	"people.list-members",
	"perks.list",
	"perks.list-requests",
	"perks.list-requests-for-perk",
	"perks.my-open-requests",
	"projects.list",
	"suggestions.list",
	"suggestions.list-pending-events",
	"tasks.list",
];

describe("list rows", () => {
	it("every list command declares its row and no other command does", () => {
		const withRow = committed.commands
			.filter((command) => command.row !== undefined)
			.map((command) => command.command);
		expect([...withRow].sort()).toEqual([...LIST_COMMANDS].sort());
	});
});

// A name resolves to an id wherever the id sits: a union member's field, or a nullable id.
type Node = { fieldType?: unknown; value?: unknown };

/** The validator of the field `name`, found through unions, arrays and objects. */
function fieldNamed(
	node: unknown,
	name: string
): Record<string, unknown> | undefined {
	if (node === null || typeof node !== "object") return undefined;
	const { fieldType, value } = node as Node;
	if (fieldType !== undefined) return fieldNamed(fieldType, name);
	if (Array.isArray(value)) {
		for (const member of value) {
			const found = fieldNamed(member, name);
			if (found !== undefined) return found;
		}
		return undefined;
	}
	if (value === null || typeof value !== "object") return undefined;
	const fields = value as Record<string, unknown>;
	if (name in fields) return fields[name] as Record<string, unknown>;
	for (const field of Object.values(fields)) {
		const found = fieldNamed(field, name);
		if (found !== undefined) return found;
	}
	return undefined;
}

describe("resolvable marks", () => {
	it("marks a v.id arg (tasks.create projectId) as resolvable; log.history person is a checked string", () => {
		// log.history's person is a string checked at runtime (main's design), so it is not a resolvable id.
		const history = committed.commands.find(
			(command) => command.command === "log.history"
		);
		expect(fieldNamed(history?.args, "person")?.resolvable).toBeFalsy();
		const create = committed.commands.find(
			(command) => command.command === "tasks.create"
		);
		expect(fieldNamed(create?.args, "projectId")?.resolvable).toBe(true);
	});
});

describe("per-table names", () => {
	it("every resolve table has a noun, plural, examples and a list command that lists rows", () => {
		const listIds = committed.commands
			.filter((command) => command.row !== undefined)
			.map((command) => command.command);
		for (const table of RESOLVE_TABLES) {
			const info = committed.tables[table];
			expect(info.noun, table).not.toBe("");
			expect(info.plural, table).not.toBe("");
			expect(info.examples.length, table).toBeGreaterThanOrEqual(2);
			expect(info.none, table).not.toBe("");
			expect(listIds, `${table} -> ${info.list}`).toContain(info.list);
		}
	});
});

describe("spec words", () => {
	it("every command declares a past-tense verb", () => {
		for (const command of committed.commands)
			expect(command.done.trim(), command.command).not.toBe("");
	});
});

/** The paths of the literal-union members (within an arg's type) that carry no label. */
function unlabelledIn(node: unknown, path: string, command: string): string[] {
	if (node === null || typeof node !== "object") return [];
	const { type, value } = node as { type?: unknown; value?: unknown };
	if (type === "array") return unlabelledIn(value, `${path}[]`, command);
	if (type === "object" && value !== null && typeof value === "object")
		return Object.entries(
			value as Record<string, { fieldType?: unknown }>
		).flatMap(([name, field]) =>
			unlabelledIn(field.fieldType, `${path}.${name}`, command)
		);
	if (type !== "union" || !Array.isArray(value)) return [];
	const members = value as { type?: unknown; label?: unknown }[];
	const literals = members.filter((member) => member.type === "literal");
	const missing =
		literals.length === members.length
			? literals.filter((member) => typeof member.label !== "string")
			: [];
	return [
		...missing.map(() => `${command} ${path}`),
		...members.flatMap((member) => unlabelledIn(member, path, command)),
	];
}

describe("enum labels", () => {
	it("every literal member of a command arg carries its label", () => {
		const unlabelled = committed.commands.flatMap((command) =>
			Object.entries(
				(
					command.args as {
						value?: Record<string, { fieldType?: unknown }>;
					}
				).value ?? {}
			).flatMap(([name, field]) =>
				unlabelledIn(field.fieldType, name, command.command)
			)
		);
		expect(unlabelled).toEqual([]);
	});
});
