import type { TestConvex } from "convex-test";
import { describe, expect, it } from "vitest";

import { asBackend, declaring } from "../../test-stubs/heldCardTesting.ts";
import type { CliSpec } from "../lib/cliSpec.ts";
import schema from "../schema.ts";

import { heldLinesOf, referencesOf } from "./argumentLines.ts";
import { commandEntry, type ApprovalCommand } from "./commandRegistry.ts";
import {
	cardJsonOf,
	cardOfJson,
	heldCardOf,
	type HeldCardSpec,
	pageRecordsOf,
} from "./heldCard.ts";
import { RESOLVE_TABLE_INFO } from "./resolveTables.ts";

type Backend = TestConvex<typeof schema>;

const T0 = Date.UTC(2026, 11, 12, 9, 0, 0);
const NONE: HeldCardSpec = {};

function specOf(overrides: Partial<CliSpec>): CliSpec {
	return {
		command: "test.command",
		entity: "task",
		done: "done",
		action: "act",
		target: "none",
		describe: "A test command",
		whenToUse: "Use in tests.",
		approval: ["notify"],
		...overrides,
	};
}

const CREATE: ApprovalCommand = {
	spec: specOf({
		command: "tasks.create",
		target: "result",
		defaults: { status: "backlog" },
	}),
	fields: declaring("title", "dueDate", "status"),
	rowLabel: "title",
};

const UPDATE_TASK: ApprovalCommand = {
	spec: specOf({ command: "tasks.update", target: "taskId" }),
	idArgs: { taskId: "tasks" },
	fields: declaring("taskId", "title", "status"),
};

const REMOVE_MANY: ApprovalCommand = {
	spec: specOf({ command: "tasks.remove-many", target: "taskIds" }),
	idListArgs: { taskIds: "tasks" },
	fields: declaring("taskIds"),
};

const PERSON_UPDATE: ApprovalCommand = {
	spec: specOf({ command: "people.update", target: "personId" }),
	idArgs: { personId: "people" },
	fields: declaring("personId", "firstName"),
};

async function seedPerson(backend: Backend) {
	return backend.run((context) =>
		context.db.insert("people", {
			email: "member@example.com",
			firstName: "Ada",
			lastName: "Lovelace",
			tier: "board",
			stage: "active",
			stageSince: T0,
		})
	);
}

async function seedTask(backend: Backend, dueDate?: number) {
	return backend.run((context) =>
		context.db.insert("tasks", {
			title: "Sort the storage room",
			status: "backlog",
			assigneeIds: [],
			...(dueDate === undefined ? {} : { dueDate }),
		})
	);
}

describe("heldCardOf: create", () => {
	it("holds the passed args and the declared defaults the call did not pass; the row label is not a field", async () => {
		const backend = asBackend();
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				CREATE,
				{ title: "Check extinguishers", approvalId: "dropped" },
				NONE
			)
		);
		expect(card).toEqual({
			isCreate: true,
			records: [
				{
					values: { title: "Check extinguishers", status: "backlog" },
					before: {},
					names: {},
					fields: [],
				},
			],
		});
	});

	it("lists every passed arg except the row label as a field", async () => {
		const backend = asBackend();
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				CREATE,
				{ title: "Check extinguishers", dueDate: T0, status: "done" },
				NONE
			)
		);
		expect(card.records[0]?.fields).toEqual(["dueDate", "status"]);
	});
});

describe("heldCardOf: update", () => {
	it("holds only the passed args as values, and the document's differing value as before", async () => {
		const backend = asBackend();
		const taskId = await seedTask(backend);
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				UPDATE_TASK,
				{
					taskId: String(taskId),
					title: "Sort the loft",
					status: "backlog",
				},
				NONE
			)
		);
		expect(card).toEqual({
			isCreate: false,
			records: [
				{
					values: { title: "Sort the loft", status: "backlog" },
					before: { title: "Sort the storage room" },
					names: {},
					fields: ["title", "status"],
				},
			],
		});
	});

	it("gives an unchanged arg no before value", async () => {
		const backend = asBackend();
		const taskId = await seedTask(backend);
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				UPDATE_TASK,
				{ taskId: String(taskId), title: "Sort the storage room" },
				NONE
			)
		);
		expect(card.records).toHaveLength(1);
		const record = card.records[0];
		expect(record.before).toEqual({});
		expect(record.values).toEqual({ title: "Sort the storage room" });
	});

	it("never reads a field the call does not name: an update of firstName does not hold email", async () => {
		const backend = asBackend();
		const personId = await seedPerson(backend);
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				PERSON_UPDATE,
				{ personId: String(personId), firstName: "Grace" },
				NONE
			)
		);
		expect(card.records).toHaveLength(1);
		const record = card.records[0];
		expect(record.values).toEqual({ firstName: "Grace" });
		expect(record.before).toEqual({ firstName: "Ada" });
		expect(Object.keys(record.values)).not.toContain("email");
		expect(Object.keys(record.before)).not.toContain("email");
	});

	it("holds an empty record for a missing document", async () => {
		const backend = asBackend();
		const taskId = await seedTask(backend);
		await backend.run((context) => context.db.delete(taskId));
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				UPDATE_TASK,
				{ taskId: String(taskId), title: "Anything" },
				NONE
			)
		);
		expect(card).toEqual({
			isCreate: false,
			records: [{ values: {}, before: {}, names: {}, fields: [] }],
		});
	});

	it("holds an empty record for a malformed id", async () => {
		const backend = asBackend();
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				UPDATE_TASK,
				{ taskId: "not-an-id", title: "Anything" },
				NONE
			)
		);
		expect(card.records).toEqual([
			{ values: {}, before: {}, names: {}, fields: [] },
		]);
	});
});

describe("heldCardOf: delete with a summary", () => {
	it("holds the summary fields read from the record, and no before values", async () => {
		const backend = asBackend();
		const taskId = await seedTask(backend, T0);
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				{
					...UPDATE_TASK,
					spec: specOf({
						command: "tasks.remove",
						target: "taskId",
						action: "delete",
					}),
				},
				{ taskId: String(taskId) },
				{ summary: ["dueDate"] }
			)
		);
		expect(card).toEqual({
			isCreate: false,
			records: [
				{
					values: { dueDate: T0 },
					before: {},
					names: {},
					fields: ["dueDate"],
				},
			],
		});
	});

	it("leaves out a summary field the record does not have", async () => {
		const backend = asBackend();
		const taskId = await seedTask(backend);
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				UPDATE_TASK,
				{ taskId: String(taskId) },
				{ summary: ["dueDate"] }
			)
		);
		expect(card.records).toEqual([
			{ values: {}, before: {}, names: {}, fields: ["dueDate"] },
		]);
	});
});

describe("heldCardOf: a state change", () => {
	it("holds the values and before values the change function returns", async () => {
		const backend = asBackend();
		const taskId = await seedTask(backend);
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				{
					...UPDATE_TASK,
					spec: specOf({ command: "tasks.move", target: "taskId" }),
				},
				{ taskId: String(taskId), status: "done" },
				{
					change: (_context, record, args) =>
						Promise.resolve([
							{
								field: "status",
								before: record.status ?? null,
								after: args.status ?? null,
							},
						]),
				}
			)
		);
		expect(card).toEqual({
			isCreate: false,
			records: [
				{
					values: { status: "done" },
					before: { status: "backlog" },
					names: {},
					fields: ["status"],
				},
			],
		});
	});
});

describe("heldCardOf: id lists", () => {
	it("holds one record per id, in the order the call gave them", async () => {
		const backend = asBackend();
		const first = await seedTask(backend, T0);
		const second = await seedTask(backend, T0 + 1);
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				REMOVE_MANY,
				{ taskIds: [String(second), String(first)] },
				{ summary: ["dueDate"] }
			)
		);
		expect(card.records.map((record) => record.values)).toEqual([
			{ dueDate: T0 + 1 },
			{ dueDate: T0 },
		]);
	});

	it("holds an empty record for a list entry whose document is gone", async () => {
		const backend = asBackend();
		const kept = await seedTask(backend, T0);
		const gone = await seedTask(backend, T0 + 1);
		await backend.run((context) => context.db.delete(gone));
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				REMOVE_MANY,
				{ taskIds: [String(kept), String(gone)] },
				{ summary: ["dueDate"] }
			)
		);
		expect(card.records).toEqual([
			{
				values: { dueDate: T0 },
				before: {},
				names: {},
				fields: ["dueDate"],
			},
			{ values: {}, before: {}, names: {}, fields: [] },
		]);
	});
});

describe("pageRecordsOf", () => {
	const record = {
		values: { title: "Check" },
		before: {},
		names: {},
		fields: ["title"],
	};

	it("resolves a single create's fields to all", () => {
		expect(
			pageRecordsOf({ isCreate: true, records: [record] }, 1)[0]?.fields
		).toBe("all");
	});

	it("keeps the stored fields for a create in a batch of two", () => {
		expect(
			pageRecordsOf({ isCreate: true, records: [record] }, 2)[0]?.fields
		).toEqual(["title"]);
	});

	it("keeps the stored fields for a single update", () => {
		expect(
			pageRecordsOf({ isCreate: false, records: [record] }, 1)[0]?.fields
		).toEqual(["title"]);
	});

	it("round-trips a card through its stored JSON", () => {
		const card = {
			isCreate: false,
			records: [
				{
					values: { dueDate: T0, tags: ["a", "b"] },
					before: { dueDate: null },
					names: {},
					fields: ["dueDate", "tags"],
				},
			],
		};
		expect(cardOfJson(cardJsonOf(card))).toEqual(card);
	});
});

const PERK_CREATE: ApprovalCommand = {
	spec: specOf({ command: "perks.request", target: "result" }),
	idArgs: { perkId: "perks" },
	fields: declaring("perkId", "note"),
};

const PROJECT_UPDATE: ApprovalCommand = {
	spec: specOf({ command: "tasks.update", target: "taskId" }),
	idArgs: { taskId: "tasks", projectId: "projects" },
	fields: declaring("taskId", "projectId", "title"),
};

async function seedPerk(backend: Backend) {
	return backend.run((context) =>
		context.db.insert("perks", {
			partner: "Example Partner",
			title: "Coworking pass",
			terms: "Ten days a month.",
			category: "cloud",
			createdAt: T0,
		})
	);
}

async function seedProject(backend: Backend, name: string) {
	return backend.run((context) => context.db.insert("projects", { name }));
}

describe("heldCardOf: names", () => {
	it("names a create's id arg by its display name", async () => {
		const backend = asBackend();
		const perkId = await seedPerk(backend);
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				PERK_CREATE,
				{ perkId: String(perkId), note: "For the loft" },
				NONE
			)
		);
		expect(card.records[0]?.names).toEqual({
			[String(perkId)]: "Example Partner · Coworking pass",
		});
	});

	it("names the id an update holds, and the id it held before", async () => {
		const backend = asBackend();
		const oldProject = await seedProject(backend, "Spring fair");
		const newProject = await seedProject(backend, "Winter gala");
		const taskId = await backend.run((context) =>
			context.db.insert("tasks", {
				title: "Book the hall",
				status: "backlog",
				assigneeIds: [],
				projectId: oldProject,
			})
		);
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				PROJECT_UPDATE,
				{ taskId: String(taskId), projectId: String(newProject) },
				NONE
			)
		);
		expect(card.records[0]?.values).toEqual({
			projectId: String(newProject),
		});
		expect(card.records[0]?.before).toEqual({
			projectId: String(oldProject),
		});
		expect(card.records[0]?.names).toEqual({
			[String(newProject)]: "Winter gala",
			[String(oldProject)]: "Spring fair",
		});
	});

	it("maps a deleted document's id to the id itself", async () => {
		const backend = asBackend();
		const perkId = await seedPerk(backend);
		await backend.run((context) => context.db.delete(perkId));
		const card = await backend.run((context) =>
			heldCardOf(context, PERK_CREATE, { perkId: String(perkId) }, NONE)
		);
		expect(card.records[0]?.names).toEqual({
			[String(perkId)]: String(perkId),
		});
	});

	it("names an id a state change reads from the document, by the table the change gives", async () => {
		const backend = asBackend();
		const project = await seedProject(backend, "Spring fair");
		const taskId = await backend.run((context) =>
			context.db.insert("tasks", {
				title: "Book the hall",
				status: "backlog",
				assigneeIds: [],
			})
		);
		const named = await backend.run((context) =>
			heldCardOf(
				context,
				{
					...PROJECT_UPDATE,
					spec: specOf({ command: "tasks.assign", target: "taskId" }),
				},
				{ taskId: String(taskId) },
				{
					change: () =>
						Promise.resolve([
							{
								field: "projectId",
								before: null,
								after: project,
								table: "projects",
							},
						]),
				}
			)
		);
		expect(named.records[0]?.names).toEqual({
			[String(project)]: "Spring fair",
		});
	});

	it("passes the reader to the change, so it can read another document", async () => {
		const backend = asBackend();
		const project = await seedProject(backend, "Spring fair");
		const taskId = await backend.run((context) =>
			context.db.insert("tasks", {
				title: "Book the hall",
				status: "backlog",
				assigneeIds: [],
			})
		);
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				{
					...PROJECT_UPDATE,
					spec: specOf({ command: "tasks.assign", target: "taskId" }),
				},
				{ taskId: String(taskId), projectId: String(project) },
				{
					change: async (reader, _record, args) => {
						const found = await reader.db.get(
							reader.db.normalizeId(
								"projects",
								typeof args.projectId === "string"
									? args.projectId
									: ""
							) ?? project
						);
						return [
							{
								field: "title",
								before: null,
								after: found?.name ?? null,
							},
						];
					},
				}
			)
		);
		expect(card.records[0]?.values).toEqual({ title: "Spring fair" });
	});

	it("names a nullable id arg when it is set, and holds null with no name when it is not", async () => {
		const backend = asBackend();
		const personId = await seedPerson(backend);
		const nullableCreate: ApprovalCommand = {
			spec: specOf({ command: "guests.set-host", target: "result" }),
			idArgs: { hostedById: "people" },
			fields: declaring("hostedById", "title"),
		};
		const set = await backend.run((context) =>
			heldCardOf(
				context,
				nullableCreate,
				{ hostedById: String(personId), title: "Dinner" },
				NONE
			)
		);
		expect(set.records[0]?.names).toEqual({
			[String(personId)]: "Ada Lovelace",
		});
		const unset = await backend.run((context) =>
			heldCardOf(
				context,
				nullableCreate,
				{ hostedById: null, title: "Dinner" },
				NONE
			)
		);
		expect(unset.records[0]?.values).toEqual({
			hostedById: null,
			title: "Dinner",
		});
		expect(unset.records[0]?.names).toEqual({});
	});
});

describe("heldCardOf: a summary's id fields", () => {
	it("names a summary field that holds an id, by the table the spec gives", async () => {
		const backend = asBackend();
		const project = await seedProject(backend, "Spring fair");
		const taskId = await backend.run((context) =>
			context.db.insert("tasks", {
				title: "Book the hall",
				status: "backlog",
				assigneeIds: [],
				projectId: project,
			})
		);
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				{
					...UPDATE_TASK,
					spec: specOf({
						command: "tasks.remove",
						target: "taskId",
						action: "delete",
					}),
				},
				{ taskId: String(taskId) },
				{
					summary: ["projectId"],
					summaryTables: { projectId: "projects" },
				}
			)
		);
		expect(card.records[0]?.names).toEqual({
			[String(project)]: "Spring fair",
		});
	});
});

describe("events.update with a picture", () => {
	const PICTURE = "storage-picture-1";

	it("holds the picture id as a value and names no record for it", async () => {
		const backend = asBackend();
		const eventId = await seedEvent(backend);
		const entry = commandEntry("events.update");
		if (entry === undefined) throw new Error("events.update has no entry");
		const args = { eventId: String(eventId), pictureId: PICTURE };
		const card = await backend.run((context) =>
			heldCardOf(context, entry, args, {})
		);
		expect(card.records[0]?.values).toMatchObject({ pictureId: PICTURE });
		expect(card.records[0]?.names).not.toHaveProperty(PICTURE);
	});

	it("shows the picture id as a request line, not a record", async () => {
		const backend = asBackend();
		const eventId = await seedEvent(backend);
		const entry = commandEntry("events.update");
		if (entry === undefined) throw new Error("events.update has no entry");
		const args = { eventId: String(eventId), pictureId: PICTURE };
		const lines = await backend.run(async (context) => {
			const references = await referencesOf(context, entry, args);
			return heldLinesOf(context, entry, args, references);
		});
		const line = lines.lines.find((item) => item.key === "pictureId");
		expect(line?.value).toBe(PICTURE);
	});
});

describe("a nullable id arg in a request's lines", () => {
	it("shows the name of the record it sets", async () => {
		const backend = asBackend();
		const personId = await seedPerson(backend);
		const entry = setHostEntry();
		const args = { hostedById: String(personId) };
		const lines = await backend.run(async (context) =>
			heldLinesOf(
				context,
				entry,
				args,
				await referencesOf(context, entry, args)
			)
		);
		expect(
			lines.lines.find((item) => item.key === "hostedById")?.value
		).toBe("Ada Lovelace");
	});

	it("shows the table's none text when it is null", async () => {
		const backend = asBackend();
		const entry = setHostEntry();
		const args = { hostedById: null };
		const lines = await backend.run(async (context) =>
			heldLinesOf(
				context,
				entry,
				args,
				await referencesOf(context, entry, args)
			)
		);
		expect(
			lines.lines.find((item) => item.key === "hostedById")?.value
		).toBe(RESOLVE_TABLE_INFO.people.none);
	});
});

describe("a create's lines", () => {
	it("show no before value read from a record another id arg names", async () => {
		const backend = asBackend();
		const projectId = await backend.run((context) =>
			context.db.insert("projects", {
				name: "Example project",
				description: "The project's own description.",
			})
		);
		const entry = commandEntry("tasks.create");
		if (entry === undefined) throw new Error("tasks.create is not held");
		const args = {
			title: "Check the fire extinguishers",
			description: "Check each gauge.",
			projectId: String(projectId),
		};
		const lines = await backend.run(async (context) =>
			heldLinesOf(
				context,
				entry,
				args,
				await referencesOf(context, entry, args)
			)
		);
		expect(
			lines.lines.find((item) => item.key === "description")?.before
		).toBeUndefined();
	});
});

async function seedEvent(backend: Backend) {
	return backend.run((context) =>
		context.db.insert("events", {
			name: "Open Studio",
			startsAt: T0,
			endsAt: T0 + 3_600_000,
			startsAtLocal: "2026-12-12T09:00:00+00:00[UTC]",
			endsAtLocal: "2026-12-12T10:00:00+00:00[UTC]",
			createdAt: T0,
		})
	);
}

function setHostEntry(): ApprovalCommand {
	const entry = commandEntry("guests.set-host");
	if (entry === undefined) throw new Error("guests.set-host has no entry");
	return entry;
}
