import { expect, test } from "vitest";

import { bearerMatches, secretMatches, tokenAccess } from "./secret.ts";

const SECRET = "s3cret-for-tests";

test("secretMatches: equal only, never with an unset secret", async () => {
	expect(await secretMatches(SECRET, SECRET)).toBe(true);
	expect(await secretMatches("nope", SECRET)).toBe(false);
	expect(await secretMatches(null, SECRET)).toBe(false);
	expect(await secretMatches("", undefined)).toBe(false);
});

test.each([
	["no header", null, SECRET, false],
	["another scheme", `Basic ${SECRET}`, SECRET, false],
	["a bare secret", SECRET, SECRET, false],
	["the wrong secret", "Bearer wrong", SECRET, false],
	["the right secret", `Bearer ${SECRET}`, SECRET, true],
	["an unset secret", `Bearer ${SECRET}`, undefined, false],
	["an empty bearer", "Bearer ", SECRET, false],
] as const)("bearerMatches: %s", async (_case, header, secret, matches) => {
	expect(await bearerMatches(header, secret)).toBe(matches);
});

test.each([
	[null, undefined, "not found"],
	["Bearer x", "", "not found"],
	[null, "t", "unauthorized"],
	["Bearer wrong", "t", "unauthorized"],
	["t", "t", "unauthorized"],
	["Bearer t", "t", "ok"],
] as const)(
	"tokenAccess(%j, %j) is %s",
	async (authorization, token, access) => {
		expect(await tokenAccess(authorization, token)).toBe(access);
	}
);
