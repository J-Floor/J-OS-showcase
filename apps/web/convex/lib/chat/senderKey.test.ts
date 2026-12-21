import { describe, expect, it } from "vitest";

import type { Doc } from "../../_generated/dataModel";

import { phoneDigits, senderKeysOf } from "./senderKey.ts";

// The bot's chatIds.test.ts pins the same pair: change both together.
const SECRET = "test-secret";
const DIGITS = `41${"79".padEnd(9, "0")}`;
const PHONE_DIGEST =
	"25bbf9c0a8609c6adeec49078546663b936a72101c8df78a29a41e3cdca822a0";

function person(id: string, phone?: string): Doc<"people"> {
	return { _id: id, phone } as unknown as Doc<"people">;
}

describe("phoneDigits", () => {
	it.each([
		{ phone: "+41 79 000 00 00", digits: DIGITS },
		{ phone: "+41 (0)79 000 00 00", digits: DIGITS },
		{ phone: "0041 79 000 00 00", digits: DIGITS },
		{ phone: "079 000 00 00", digits: DIGITS },
		{ phone: "79 000 00 00", digits: null },
		{ phone: "n/a", digits: null },
		{ phone: "+41", digits: null },
	])("$phone is $digits", ({ phone, digits }) => {
		expect(phoneDigits(phone)).toBe(digits);
	});
});

describe("senderKeysOf", () => {
	it("finds a person by the key the bot sends", async () => {
		const people = [person("p1", "+41 79 000 00 00"), person("p2")];
		const byKey = await senderKeysOf(people, SECRET);
		expect(byKey.get(PHONE_DIGEST)?._id).toBe("p1");
		expect(byKey.size).toBe(1);
	});
	it("names nobody for a number two people gave", async () => {
		const people = [
			person("p1", "+41 79 000 00 00"),
			person("p2", "079 000 00 00"),
		];
		const byKey = await senderKeysOf(people, SECRET);
		expect(byKey.size).toBe(0);
	});
});
