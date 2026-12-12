import { expect, test } from "vitest";

import { statsAccess } from "./legacyStats.ts";

test.each([
	[null, undefined, "not found"],
	["Bearer x", "", "not found"],
	[null, "t", "unauthorized"],
	["Bearer wrong", "t", "unauthorized"],
	["t", "t", "unauthorized"],
	["Bearer t", "t", "ok"],
] as const)(
	"statsAccess(%j, %j) is %s",
	async (authorization, token, access) => {
		expect(await statsAccess(authorization, token)).toBe(access);
	}
);
