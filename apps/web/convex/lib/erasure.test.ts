import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import type { Doc } from "../_generated/dataModel";
import schema from "../schema.ts";

import { addressesOf, legacyAddressRows } from "./erasure.ts";
import { readBudget } from "./peopleRefs.ts";

const modules = import.meta.glob("../**/*.*s");

const PERSON = {
	email: "erase-me@example.com",
	firstName: "Erase",
	lastName: "Me",
	tier: "member",
	stage: "active",
	stageSince: 1,
} as const;

const DOOR = {
	at: 1,
	kind: "door.unlock",
	module: "door",
	page: "space",
	actor: "person",
	details: { type: "door", trigger: "app", lockNames: ["Downstairs"] },
} satisfies Partial<Doc<"activityLog">>;

/** A walked activity-log row that is a field edit of `field` on `personId`. */
function fieldEdit(
	personId: string,
	field: string
): { table: "activityLog"; doc: Doc<"people"> } {
	return {
		table: "activityLog",
		doc: {
			_id: "activityLog|x",
			personId,
			kind: "person.field_edit",
			details: {
				type: "fieldEdit",
				field,
				before: "Old@Example.com",
				after: "new@example.com",
			},
		} as unknown as Doc<"people">,
	};
}

describe("addressesOf reads activity-log email edits", () => {
	it("collects both sides of a person's own email field edit, and nothing else", () => {
		const person = {
			...PERSON,
			_id: "people|me",
		} as unknown as Doc<"people">;
		const found = addressesOf(person, [
			fieldEdit("people|me", "email"),
			fieldEdit("people|me", "firstName"),
			fieldEdit("people|someone-else", "email"),
		]);
		expect(found.toSorted()).toEqual(
			[
				"new@example.com",
				"old@example.com",
				"erase-me@example.com",
			].toSorted()
		);
	});
});

describe("legacyAddressRows reads activity-log rows", () => {
	it("finds rows under an address with no personId, and leaves rows naming someone", async () => {
		const backend = convexTest(schema, modules);
		const ids = await backend.run(async (context) => {
			const other = await context.db.insert("people", {
				...PERSON,
				email: "other@example.com",
			});
			const orphan = await context.db.insert("activityLog", {
				...DOOR,
				email: "old-door@example.com",
			});
			const named = await context.db.insert("activityLog", {
				...DOOR,
				email: "old-door@example.com",
				personId: other,
			});
			const notDoor = await context.db.insert("activityLog", {
				at: 1,
				kind: "application.submitted",
				module: "people",
				page: "community",
				actor: "unknown",
				email: "old-door@example.com",
				details: { type: "none" },
			});
			return { orphan, named, notDoor };
		});

		const rows = await backend.run(async (context) => {
			const found = await legacyAddressRows(
				context,
				["old-door@example.com"],
				readBudget()
			);
			return found._unsafeUnwrap();
		});
		expect(rows.map((row) => row._id)).toEqual([ids.orphan, ids.notDoor]);
	});
});
