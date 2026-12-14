import type { TestConvex } from "convex-test";
import { describe, expect, it } from "vitest";

import { asBackend, entryOf } from "../../../test-stubs/heldCardTesting.ts";
import schema from "../../schema.ts";
import { heldCardOf } from "../heldCard.ts";

import { TASK_CARD_SPECS } from "./tasks.ts";

type Backend = TestConvex<typeof schema>;

const T0 = Date.UTC(2026, 11, 12, 9, 0, 0);

async function seedTask(backend: Backend, fields: { dueDate?: number } = {}) {
	return backend.run((context) =>
		context.db.insert("tasks", {
			title: "Sort the storage room",
			status: "backlog",
			assigneeIds: [],
			...fields,
		})
	);
}

describe("TASK_CARD_SPECS: create", () => {
	it("holds the passed args and the declared defaults, and the fields the call names but its row label", async () => {
		const backend = asBackend();
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				entryOf("tasks.create"),
				{ title: "Check extinguishers", dueDate: T0 },
				TASK_CARD_SPECS["tasks.create"] ?? {}
			)
		);
		expect(card).toEqual({
			isCreate: true,
			records: [
				{
					values: {
						title: "Check extinguishers",
						dueDate: T0,
						status: "backlog",
					},
					before: {},
					names: {},
					fields: ["dueDate"],
				},
			],
		});
	});
});

describe("TASK_CARD_SPECS: update", () => {
	it("holds only the passed fields as values, and the stored value of each that differs as before", async () => {
		const backend = asBackend();
		const taskId = await seedTask(backend);
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				entryOf("tasks.update"),
				{
					id: String(taskId),
					title: "Sort the loft",
					status: "backlog",
				},
				TASK_CARD_SPECS["tasks.update"] ?? {}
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

	it("gives an unchanged field no before value", async () => {
		const backend = asBackend();
		const taskId = await seedTask(backend);
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				entryOf("tasks.update"),
				{ id: String(taskId), title: "Sort the storage room" },
				TASK_CARD_SPECS["tasks.update"] ?? {}
			)
		);
		expect(card.records[0]?.before).toEqual({});
	});
});

describe("TASK_CARD_SPECS: remove", () => {
	it("holds the due date the removed task had, and no before value", async () => {
		const backend = asBackend();
		const taskId = await seedTask(backend, { dueDate: T0 });
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				entryOf("tasks.remove"),
				{ id: String(taskId) },
				TASK_CARD_SPECS["tasks.remove"] ?? {}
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

	it("holds one record per task of a remove-many, in the order the call gave them", async () => {
		const backend = asBackend();
		const first = await seedTask(backend, { dueDate: T0 });
		const second = await seedTask(backend, { dueDate: T0 + 1 });
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				entryOf("tasks.remove-many"),
				{ ids: [String(second), String(first)] },
				TASK_CARD_SPECS["tasks.remove-many"] ?? {}
			)
		);
		expect(card.records.map((record) => record.values)).toEqual([
			{ dueDate: T0 + 1 },
			{ dueDate: T0 },
		]);
		expect(card.records.map((record) => record.fields)).toEqual([
			["dueDate"],
			["dueDate"],
		]);
	});
});
