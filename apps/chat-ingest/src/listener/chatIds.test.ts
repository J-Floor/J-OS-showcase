import { describe, expect, it } from "vitest";

import { personIdOf } from "./chatIds.ts";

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
