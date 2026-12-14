import type { TestConvex } from "convex-test";
import { describe, expect, it } from "vitest";

import { asBackend, entryOf } from "../../../test-stubs/heldCardTesting.ts";
import schema from "../../schema.ts";
import { heldCardOf } from "../heldCard.ts";

import { PROJECT_CARD_SPECS } from "./projects.ts";

type Backend = TestConvex<typeof schema>;

const T0 = Date.UTC(2026, 11, 1);
const T1 = Date.UTC(2026, 11, 31);

async function seedProject(backend: Backend) {
	return backend.run((context) =>
		context.db.insert("projects", {
			name: "Renovation",
			startDate: T0,
			endDate: T1,
		})
	);
}

describe("PROJECT_CARD_SPECS", () => {
	it("covers the create, update and remove commands", () => {
		expect(Object.keys(PROJECT_CARD_SPECS).sort()).toEqual([
			"projects.create",
			"projects.remove",
			"projects.update",
		]);
	});
});

describe("heldCardOf: projects.create", () => {
	it("holds the passed fields as values; the row label (name) is not a field", async () => {
		const backend = asBackend();
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				entryOf("projects.create"),
				{ name: "Launch", startDate: T0 },
				PROJECT_CARD_SPECS["projects.create"] ?? {}
			)
		);
		expect(card.isCreate).toBe(true);
		expect(card.records).toHaveLength(1);
		expect(card.records[0]?.values).toMatchObject({
			name: "Launch",
			startDate: T0,
		});
		expect(card.records[0]?.before).toEqual({});
		expect(card.records[0]?.fields).toEqual(["startDate"]);
	});
});

describe("heldCardOf: projects.update", () => {
	it("holds only the passed fields, with the project's differing value as before", async () => {
		const backend = asBackend();
		const projectId = await seedProject(backend);
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				entryOf("projects.update"),
				{ id: String(projectId), startDate: T1, name: "Renovation" },
				PROJECT_CARD_SPECS["projects.update"] ?? {}
			)
		);
		expect(card).toEqual({
			isCreate: false,
			records: [
				{
					values: { startDate: T1, name: "Renovation" },
					before: { startDate: T0 },
					fields: ["startDate", "name"],
					names: {},
				},
			],
		});
	});

	it("never reads the leader or description of the project: only the passed fields are read", async () => {
		const backend = asBackend();
		const projectId = await backend.run((context) =>
			context.db.insert("projects", {
				name: "Renovation",
				description: "Secret plan",
			})
		);
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				entryOf("projects.update"),
				{ id: String(projectId), startDate: T1 },
				PROJECT_CARD_SPECS["projects.update"] ?? {}
			)
		);
		expect(card.records[0]?.before).toEqual({});
		expect(card.records[0]?.values).toEqual({ startDate: T1 });
	});
});

describe("heldCardOf: projects.remove", () => {
	it("shows the project's start and end dates, read now", async () => {
		const backend = asBackend();
		const projectId = await seedProject(backend);
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				entryOf("projects.remove"),
				{ id: String(projectId) },
				PROJECT_CARD_SPECS["projects.remove"] ?? {}
			)
		);
		expect(card).toEqual({
			isCreate: false,
			records: [
				{
					values: { startDate: T0, endDate: T1 },
					before: {},
					fields: ["startDate", "endDate"],
					names: {},
				},
			],
		});
	});

	it("shows only the dates the project holds", async () => {
		const backend = asBackend();
		const projectId = await backend.run((context) =>
			context.db.insert("projects", { name: "Open-ended", startDate: T0 })
		);
		const card = await backend.run((context) =>
			heldCardOf(
				context,
				entryOf("projects.remove"),
				{ id: String(projectId) },
				PROJECT_CARD_SPECS["projects.remove"] ?? {}
			)
		);
		expect(card.records[0]?.values).toEqual({ startDate: T0 });
	});
});
