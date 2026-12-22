import { describe, expect, it } from "vitest";

import { personIdOf, phoneKey } from "./chatIds.ts";

function phoneId(user: string): string {
	return `${user}@s.whatsapp.net`;
}

function phoneIdOf(lid: string): Promise<string | null> {
	return Promise.resolve(lid === "9@lid" ? phoneId("1:0") : null);
}

describe("personIdOf", () => {
	it.each([
		{ chatId: "9@lid", person: phoneId("1") },
		{ chatId: "8@lid", person: "8@lid" },
		{ chatId: phoneId("1"), person: phoneId("1") },
	])("$chatId is $person", async ({ chatId, person }) => {
		expect(await personIdOf(chatId, phoneIdOf)).toBe(person);
	});
});

describe("phoneKey", () => {
	it("is the key the app computes for the same number", () => {
		// The app's senderKey.test.ts pins the same pair: change both together.
		expect(
			phoneKey(phoneId(`41${"79".padEnd(9, "0")}`), "test-secret")
		).toBe(
			"25bbf9c0a8609c6adeec49078546663b936a72101c8df78a29a41e3cdca822a0"
		);
		expect(phoneKey("9@lid", "test-secret")).toBeNull();
	});
});
