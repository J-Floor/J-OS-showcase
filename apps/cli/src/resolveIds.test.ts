import type { ConvexHttpClient } from "convex/browser";
import { describe, expect, it } from "vitest";

import type { ArgumentSpec } from "./flags.ts";
import { argumentSpecs } from "./flags.ts";
import { fixtureManifest } from "./fixtures/manifest.fixture.ts";
import { looksLikeId, resolveItems } from "./resolveIds.ts";
import type { CliCommand, CliManifest } from "./manifest.ts";

const ID = "p".repeat(32);
const OTHER_ID = "q".repeat(32);

function entryNamed(command: string): CliCommand {
	const entry = fixtureManifest.commands.find((item) => item.command === command);
	if (entry === undefined) throw new Error(`no ${command} in the fixture`);
	return entry;
}

/** A command the fixture lacks, shaped as the web manifest builder emits it. */
function commandNamed(command: string, module: string, kind: CliCommand["kind"] = "query", approval?: string[]): CliCommand {
	const [, verb = ""] = command.split(".");
	return {
		command,
		entity: "thing",
		describe: `${command}.`,
		whenToUse: `Use for ${command}.`,
		module,
		kind,
		functionPath: `${module}:${verb}`,
		args: { type: "object", value: {} },
		...(approval === undefined ? {} : { approval }),
	};
}

/** The fixture plus the list commands and a non-held create that takes a project id. */
const MANIFEST: CliManifest = {
	...fixtureManifest,
	commands: [
		...fixtureManifest.commands,
		commandNamed("people.list-members", "people"),
		commandNamed("guests.list", "guests"),
		commandNamed("projects.list", "projects"),
		commandNamed("events.list", "events"),
		commandNamed("tasks.list", "tasks"),
		commandNamed("tasks.create", "tasks", "mutation"),
	],
};
const ENTRY = entryNamed("perks.decide");
/** A command that takes a person id and is not held: the default for these tests. */
const PLAIN_ENTRY = commandNamed("people.update", "people", "mutation");
const TASK_CREATE = commandNamed("tasks.create", "tasks", "mutation");
const PERSON_SPEC: ArgumentSpec = { name: "personId", flag: "person", kind: "id", optional: false, table: "people", resolvable: true };
const PROJECT_SPEC: ArgumentSpec = { name: "projectId", flag: "project-id", kind: "id", optional: true, table: "projects", resolvable: true };
const SPECS: readonly ArgumentSpec[] = [PERSON_SPEC];

type Answer = { matches: { id: string; label: string; exact: boolean }[] };

/** A fake client whose query answers with `answer` and records each call's args. */
function fakeClient(answer: (args: Record<string, unknown>) => Answer) {
	const calls: Record<string, unknown>[] = [];
	const client = {
		query: (_reference: unknown, args: Record<string, unknown>) => {
			calls.push(args);
			// A throw in the answer becomes a rejected call, as a failed request does.
			return Promise.resolve().then(() => answer(args));
		},
	} as unknown as ConvexHttpClient;
	return { client, calls };
}

function run(
	client: ConvexHttpClient,
	args: Record<string, unknown>,
	options: { specs?: readonly ArgumentSpec[]; entry?: CliCommand; manifest?: CliManifest } = {}
) {
	const entry = options.entry ?? PLAIN_ENTRY;
	return resolveItems(
		{ client, entry, manifest: options.manifest ?? MANIFEST, specs: options.specs ?? SPECS },
		[{ command: entry.command, args }]
	);
}

describe("id arguments that take a name", () => {
	it("passes an id-shaped value through without a lookup", async () => {
		const { client, calls } = fakeClient(() => ({ matches: [] }));
		const result = await run(client, { personId: ID });
		expect(result._unsafeUnwrap()).toEqual([{ command: PLAIN_ENTRY.command, args: { personId: ID } }]);
		expect(calls).toHaveLength(0);
	});

	it("passes an id the server does not mark resolvable, as typed", async () => {
		const { client, calls } = fakeClient(() => ({ matches: [] }));
		const specs: ArgumentSpec[] = [{ ...PERSON_SPEC, resolvable: false }];
		const result = await run(client, { personId: "Alan" }, { specs });
		expect(result._unsafeUnwrap()[0]?.args).toEqual({ personId: "Alan" });
		expect(calls).toHaveLength(0);
	});

	it("uses the id of the one match", async () => {
		const { client, calls } = fakeClient(() => ({ matches: [{ id: ID, label: "Alan Smith", exact: true }] }));
		const result = await run(client, { personId: "Alan" });
		expect(result._unsafeUnwrap()[0]?.args).toEqual({ personId: ID });
		expect(calls).toEqual([{ table: "people", name: "Alan" }]);
	});

	it("sends the name as typed, so the server reads hyphens as spaces", async () => {
		const { client, calls } = fakeClient(() => ({ matches: [{ id: ID, label: "Alex Sample", exact: true }] }));
		const result = await run(client, { personId: "Alex-Sample" });
		expect(result._unsafeUnwrap()[0]?.args).toEqual({ personId: ID });
		expect(calls).toEqual([{ table: "people", name: "Alex-Sample" }]);
	});

	it("uses the exact label when several rows match", async () => {
		const { client } = fakeClient(() => ({
			matches: [
				{ id: OTHER_ID, label: "Alan Smith", exact: false },
				{ id: ID, label: "alan", exact: true },
			],
		}));
		const result = await run(client, { personId: "Alan" });
		expect(result._unsafeUnwrap()[0]?.args).toEqual({ personId: ID });
	});

	it("fails when two rows have the same exact label, listing both", async () => {
		const { client } = fakeClient(() => ({
			matches: [
				{ id: ID, label: "Alan Smith", exact: true },
				{ id: OTHER_ID, label: "Alan Smith", exact: true },
			],
		}));
		const outcome = await run(client, { personId: "Alan Smith" });
		const error = outcome._unsafeUnwrapErr();
		expect(error.message).toBe("Several people match Alan Smith; pass the id.");
		expect(error.candidates).toEqual([
			{ id: ID, label: "Alan Smith" },
			{ id: OTHER_ID, label: "Alan Smith" },
		]);
	});

	it("fails with no match, and lists the module's list commands as next", async () => {
		const { client } = fakeClient(() => ({ matches: [] }));
		const outcome = await run(client, { personId: "Nobody" });
		const error = outcome._unsafeUnwrapErr();
		expect(error.exitCode).toBe(1);
		expect(error.message).toBe("No people named Nobody.");
		expect(error.next).toEqual(["jfloor people list-members"]);
	});

	it("lists the projects list as next when a task's project matches nothing", async () => {
		const { client } = fakeClient(() => ({ matches: [] }));
		const outcome = await run(client, { projectId: "Desk" }, { entry: TASK_CREATE, specs: [PROJECT_SPEC] });
		const error = outcome._unsafeUnwrapErr();
		expect(error.message).toBe("No projects named Desk.");
		expect(error.next).toEqual(["jfloor projects list"]);
	});

	it("points at the command's --help when the manifest has no list command", async () => {
		const { client } = fakeClient(() => ({ matches: [] }));
		const outcome = await run(client, { personId: "Nobody" }, { manifest: fixtureManifest });
		const error = outcome._unsafeUnwrapErr();
		expect(error.next).toEqual(["jfloor people update --help"]);
	});

	it("fails with several matches and none exact, listing them as candidates", async () => {
		const { client } = fakeClient(() => ({
			matches: [
				{ id: ID, label: "Alan Smith", exact: false },
				{ id: OTHER_ID, label: "Alan Jones", exact: false },
			],
		}));
		const outcome = await run(client, { personId: "Alan" });
		const error = outcome._unsafeUnwrapErr();
		expect(error.exitCode).toBe(1);
		expect(error.message).toBe("Several people match Alan; pass the id.");
		expect(error.candidates).toEqual([
			{ id: ID, label: "Alan Smith" },
			{ id: OTHER_ID, label: "Alan Jones" },
		]);
		expect(error.next).toEqual(["jfloor people update --help"]);
	});

	it("lists at most ten candidates", async () => {
		const matches = Array.from({ length: 12 }, (_, index) => ({ id: `${index}`.padStart(32, "x"), label: `Alan ${index}`, exact: false }));
		const { client } = fakeClient(() => ({ matches }));
		const outcome = await run(client, { personId: "Alan" });
		const error = outcome._unsafeUnwrapErr();
		expect(error.candidates).toHaveLength(10);
	});

	it("a held command resolves only an exact label, so a lone partial match is ambiguous", async () => {
		const { client } = fakeClient(() => ({ matches: [{ id: ID, label: "Alan Smith", exact: false }] }));
		const outcome = await run(client, { personId: "Alan" }, { entry: ENTRY });
		const error = outcome._unsafeUnwrapErr();
		expect(error.message).toBe("Several people match Alan; pass the id or the full name.");
		expect(error.candidates).toEqual([{ id: ID, label: "Alan Smith" }]);
	});

	it("a held command resolves a lone exact label match", async () => {
		const { client } = fakeClient(() => ({ matches: [{ id: ID, label: "Alan Smith", exact: true }] }));
		const result = await run(client, { personId: "alan-smith" }, { entry: ENTRY });
		expect(result._unsafeUnwrap()[0]?.args).toEqual({ personId: ID });
	});

	it("takes the server's exact flag as the verdict, not the labels", async () => {
		const { client } = fakeClient(() => ({
			matches: [
				{ id: OTHER_ID, label: "Alan", exact: false },
				{ id: ID, label: "Alan Smith", exact: true },
			],
		}));
		const result = await run(client, { personId: "Alan" });
		expect(result._unsafeUnwrap()[0]?.args).toEqual({ personId: ID });
	});

	it("a held command resolves a real id that is not 32 characters, sent as a lookup", async () => {
		const realId = "r".repeat(40);
		const { client, calls } = fakeClient(() => ({ matches: [{ id: realId, label: "Alan Smith", exact: true }] }));
		const result = await run(client, { personId: realId }, { entry: ENTRY });
		expect(result._unsafeUnwrap()[0]?.args).toEqual({ personId: realId });
		expect(calls).toEqual([{ table: "people", name: realId }]);
	});

	it("fails the whole batch when one name does not resolve, requesting nothing", async () => {
		const answers: Record<string, Answer> = {
			Alan: { matches: [{ id: ID, label: "Alan Smith", exact: false }] },
			Nobody: { matches: [] },
		};
		const { client } = fakeClient((args) => answers[String(args.name)] ?? { matches: [] });
		const items = [
			{ command: PLAIN_ENTRY.command, args: { personId: "Alan" } },
			{ command: PLAIN_ENTRY.command, args: { personId: "Nobody" } },
		];
		const result = await resolveItems({ client, entry: PLAIN_ENTRY, manifest: MANIFEST, specs: SPECS }, items);
		expect(result._unsafeUnwrapErr().message).toBe("No people named Nobody.");
	});

	it("reports a failed lookup as the call failed, exit 5 when J-OS cannot be reached", async () => {
		const { client } = fakeClient(() => {
			throw new TypeError("fetch failed");
		});
		const outcome = await run(client, { personId: "Alan" });
		const error = outcome._unsafeUnwrapErr();
		expect(error.exitCode).toBe(5);
	});
});

describe("name helpers", () => {
	it("recognises only 32 lowercase alphanumerics as an id", () => {
		expect(looksLikeId(ID)).toBe(true);
		expect(looksLikeId("Alan")).toBe(false);
		expect(looksLikeId("p".repeat(31))).toBe(false);
		expect(looksLikeId("P".repeat(32))).toBe(false);
	});

	it("reads the table of an id arg from its validator", () => {
		const specs = argumentSpecs({
			type: "object",
			value: { personId: { fieldType: { type: "id", tableName: "people" }, optional: false } },
		})._unsafeUnwrap();
		expect(specs[0]?.table).toBe("people");
	});
});

describe("entity keys", () => {
	const ENTITY_SPEC: ArgumentSpec = { name: "entity", flag: "entity", kind: "string", optional: false, entityKey: ["perks", "events"] };

	it("passes a key whose name is an id as typed, without a lookup", async () => {
		const { client, calls } = fakeClient(() => ({ matches: [] }));
		const result = await run(client, { entity: `perks:${ID}` }, { specs: [ENTITY_SPEC] });
		expect(result._unsafeUnwrap()[0]?.args).toEqual({ entity: `perks:${ID}` });
		expect(calls).toHaveLength(0);
	});

	it("looks a name up in its table and returns the key with the id", async () => {
		const { client, calls } = fakeClient(() => ({ matches: [{ id: ID, label: "Example perk", exact: true }] }));
		const result = await run(client, { entity: "perks:Example perk" }, { specs: [ENTITY_SPEC] });
		expect(result._unsafeUnwrap()[0]?.args).toEqual({ entity: `perks:${ID}` });
		expect(calls).toEqual([{ table: "perks", name: "Example perk" }]);
	});

	it("refuses a table the key does not name, and lists the tables that take a name", async () => {
		const { client, calls } = fakeClient(() => ({ matches: [] }));
		const result = await run(client, { entity: `people:${ID}` }, { specs: [ENTITY_SPEC] });
		expect(result._unsafeUnwrapErr().message).toContain("and a name for: perks, events");
		expect(calls).toHaveLength(0);
	});

	it("looks a bare name up once across the tables the server searches, keeping the ones its key may name", async () => {
		const { client, calls } = fakeClient(() => ({
			matches: [
				{ table: "perks", id: "p1", label: "Example perk", exact: true },
				{ table: "tasks", id: "t1", label: "Example perk", exact: true },
			],
		}));
		const result = await run(client, { entity: "Example perk" }, { specs: [ENTITY_SPEC] });
		expect(result._unsafeUnwrap()[0]?.args).toEqual({ entity: "perks:p1" });
		expect(calls).toEqual([{ name: "Example perk" }]);
	});

	it("looks a bare name up in every table its key may name, and names none when no table has it", async () => {
		const { client, calls } = fakeClient(() => ({ matches: [] }));
		const result = await run(client, { entity: "Example perk" }, { specs: [ENTITY_SPEC] });
		expect(result._unsafeUnwrapErr().message).toBe("No perks or events named Example perk.");
		expect(calls).toEqual([{ name: "Example perk" }]);
	});

	it("refuses a bare id, which names no table", async () => {
		const { client, calls } = fakeClient(() => ({ matches: [] }));
		const result = await run(client, { entity: ID }, { specs: [ENTITY_SPEC] });
		expect(result._unsafeUnwrapErr().message).toContain("takes <table>:<name or id>");
		expect(calls).toHaveLength(0);
	});
});
