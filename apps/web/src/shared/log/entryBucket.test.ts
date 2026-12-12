import { describe, expect, it } from "vitest";

import { bucketOf } from "./entryBucket.ts";

describe("bucketOf", () => {
	it.each([
		["person.transition", "people", "Transitions"],
		["person.merge", "people", "Transitions"],
		["person.field_edit", "people", "Field edits"],
		["person.board_task", "people", "Board tasks"],
		["person.step", "people", "Onboarding steps"],
		["person.email", "people", "Emails"],
		["person.wifi_open", "people", "Wi-Fi"],
		["person.note_added", "people", "Notes"],
		["person.host_set", "people", "Hosting"],
		["door.unlock", "door", "Door"],
		["perk.created", "perks", "Perks"],
	] as const)("%s falls under %s's %s chip", (kind, module, bucket) => {
		expect(bucketOf({ kind, module })).toBe(bucket);
	});
});
