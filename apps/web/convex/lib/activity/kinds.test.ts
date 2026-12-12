import { describe, expect, it } from "vitest";

import schema from "../../schema.ts";

import { MODULE_OF, RETENTION_OF, activityKind } from "./kinds.ts";

const KINDS = activityKind.members.map((member) => member.value);

describe("activity kinds", () => {
	it("gives every kind a module and a retention class", () => {
		for (const kind of KINDS) {
			expect(MODULE_OF[kind]).toBeDefined();
			expect(RETENTION_OF[kind]).toBeDefined();
		}
	});

	it("keeps door and Wi-Fi opens 12 months and system rows 90 days", () => {
		for (const kind of KINDS) {
			if (kind.startsWith("door.") || kind === "person.wifi_open")
				expect(RETENTION_OF[kind]).toBe("access");
			else if (kind.startsWith("system."))
				expect(RETENTION_OF[kind]).toBe("system");
			else expect(RETENTION_OF[kind]).toBe("audit");
		}
	});

	it("no longer logs the lifecycle-duplicate application kinds", () => {
		expect(KINDS).not.toContain("application.decided");
		expect(KINDS).not.toContain("application.undenied");
	});

	it("namespaces every kind as <area>.<verb>", () => {
		for (const kind of KINDS) expect(kind).toMatch(/^[a-zA-Z]+\.[a-z_]+$/);
	});

	it("defines the activityLog table with its indexes", () => {
		const table = schema.tables.activityLog;
		const names = table[" indexes"]().map((index) => index.indexDescriptor);
		expect(names).toEqual(
			expect.arrayContaining([
				"by_at",
				"by_module_and_at",
				"by_kind_and_at",
				"by_actorId_and_at",
				"by_actorId_and_personId_and_at",
				"by_personId_and_at",
				"by_entity_and_at",
				"by_related_and_at",
				"by_email",
				"by_personId_and_slot_and_outcome_and_at",
				"by_personId_and_kind_and_at",
				"by_module_and_actorId_and_at",
				"by_module_and_personId_and_at",
			])
		);
		// Search indexes are not in " indexes"(); the table keeps them privately.
		const search = (
			table as unknown as {
				searchIndexes: {
					indexDescriptor: string;
					searchField: string;
					filterFields: string[];
				}[];
			}
		).searchIndexes;
		expect(search).toEqual([
			{
				indexDescriptor: "search_label",
				searchField: "label",
				filterFields: ["module", "actorId", "personId"],
			},
			{
				indexDescriptor: "search_text",
				searchField: "searchText",
				filterFields: ["module", "actorId", "personId"],
			},
		]);
	});
});
