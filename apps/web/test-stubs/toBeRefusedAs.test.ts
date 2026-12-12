import { convexTest } from "convex-test";
import { expect, test } from "vitest";

import { api } from "../convex/_generated/api";
import schema from "../convex/schema.ts";

const modules = import.meta.glob("../convex/**/*.*s");

test("passes on the refusal's code and fails on another", async () => {
	const backend = convexTest(schema, modules);
	await expect(
		backend.mutation(api.projects.create, { name: "P" })
	).toBeRefusedAs("NotAuthenticated");
	await expect(
		expect(
			backend.mutation(api.projects.create, { name: "P" })
		).toBeRefusedAs("Forbidden")
	).rejects.toThrow(/refused as Forbidden.*NotAuthenticated/);
});

test("fails when the promise resolves", async () => {
	await expect(
		expect(Promise.resolve(1)).toBeRefusedAs("Forbidden")
	).rejects.toThrow(/resolved/);
});

test("fails when the promise rejects with something that is no refusal", async () => {
	await expect(
		expect(Promise.reject(new Error("x"))).toBeRefusedAs("Forbidden")
	).rejects.toThrow(/threw/);
});
