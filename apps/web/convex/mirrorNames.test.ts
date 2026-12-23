import { convexTest } from "convex-test";
import { expect, test, vi } from "vitest";

import { someoneIn } from "../test-stubs/someoneIn.ts";

import { internal } from "./_generated/api";
import { mirrorNamesResponse } from "./lib/mirrorNames.ts";
import { hashesOfPeople, type NamedPerson } from "./lib/privateNames.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("/convex/**/*.*s");
const TOKEN = "names-token-for-tests";
const ZOE: NamedPerson = {
	email: "zoe@example.com",
	firstName: "Zoë",
	lastName: "Testperson",
};

function ask(authorization: string | undefined, token = TOKEN) {
	const people = vi.fn(() => Promise.resolve([ZOE]));
	const request = new Request("https://example.com/mirror/names", {
		headers: authorization === undefined ? {} : { authorization },
	});
	return mirrorNamesResponse(request, { token, people }).then((response) => ({
		response,
		people,
	}));
}

test.each([
	["no token configured", `Bearer ${TOKEN}`, "", 404],
	["no header", undefined, TOKEN, 401],
	["a wrong token", "Bearer nope", TOKEN, 401],
] as const)("%s reads nobody", async (_case, header, token, status) => {
	const { response, people } = await ask(header, token);
	expect(response.status).toBe(status);
	expect(await response.text()).toBe("");
	expect(people).not.toHaveBeenCalled();
});

test("the right token gets hashes, one per line, and no name", async () => {
	const { response } = await ask(`Bearer ${TOKEN}`);
	const text = await response.text();
	expect(response.status).toBe(200);
	expect(response.headers.get("cache-control")).toBe("no-store");
	expect(text).toMatch(/^(?:[0-9a-f]{16}\n){4}$/);
	expect(text).not.toMatch(/testperson/i);
});

test("the hashes ignore accents, case and the order of the people", async () => {
	const plain = { ...ZOE, firstName: "ZOE", email: "ZOE@example.com" };
	const ann = { email: "a@example.com", firstName: "Ann", lastName: "Other" };
	expect(await hashesOfPeople([ZOE, ann])).toEqual(
		await hashesOfPeople([ann, plain])
	);
});

test("one word alone is not looked for, but the email is", async () => {
	const account = { ...ZOE, firstName: "Testperson", lastName: "" };
	expect(await hashesOfPeople([account])).toHaveLength(1);
});

test("everyone includes people of every tier", async () => {
	const backend = convexTest(schema, modules);
	await someoneIn("member", { firstName: "Ann" }).signsInTo(backend);
	await someoneIn("guest", { firstName: "Bea" }).signsInTo(backend);
	const people = await backend.query(internal.mirrorNames.everyone, {});
	expect(people.map((person) => person.firstName).toSorted()).toEqual([
		"Ann",
		"Bea",
	]);
});
