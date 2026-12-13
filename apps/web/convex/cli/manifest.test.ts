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
			})
		);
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
	it("refuses a web caller", async () => {
		const backend = convexTest(schema, convexModulesForBackend);
		await seedPerson(backend, "member@example.com");
		const asWeb = backend.withIdentity({ email: "member@example.com" });
		await expect(
			asWeb.query(anyApi.cli.manifest.manifest, {})
		).rejects.toThrow("not available to the command-line client");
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
