// @vitest-environment edge-runtime
import { convexTest } from "convex-test";
import { expect, test } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { triggers } from "./lib/functions.ts";
import type { Tier } from "./lib/lifecycleTypes.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

async function seedPerson(
	backend: ReturnType<typeof convexTest>,
	{ tier, email }: { tier: Tier; email: string }
): Promise<Id<"people">> {
	return backend.run((context) =>
		context.db.insert("people", {
			email,
			firstName: "F",
			lastName: "L",
			tier,
			stage: "active",
			stageSince: Date.now(),
		})
	);
}

test("forCoreAndBoard refuses a member", async () => {
	const backend = convexTest(schema, modules);
	await seedPerson(backend, { tier: "member", email: "m@example.com" });
	await expect(
		backend
			.withIdentity({ email: "m@example.com" })
			.mutation(api.projects.create, { name: "P" })
	).rejects.toThrow(/Forbidden/);
});

test("forCoreAndBoard refuses a signed-out caller", async () => {
	const backend = convexTest(schema, modules);
	await expect(
		backend.mutation(api.projects.create, { name: "P" })
	).rejects.toThrow(/NotAuthenticated/);
});

test("forCoreAndBoard injects the viewer", async () => {
	const backend = convexTest(schema, modules);
	const core = await seedPerson(backend, {
		tier: "core",
		email: "c@example.com",
	});
	const id = await backend
		.withIdentity({ email: "c@example.com" })
		.mutation(api.projects.create, { name: "P" });
	const row = await backend.run((context) => context.db.get(id));
	expect(row?.createdBy).toBe(core);
});

test("a registered trigger sees writes made through mutation", async () => {
	const seen: string[] = [];
	const previous = triggers.registered.projects?.slice();
	triggers.register("projects", (_context, change) => {
		seen.push(change.operation);
		return Promise.resolve();
	});
	try {
		const backend = convexTest(schema, modules);
		await seedPerson(backend, { tier: "core", email: "c@example.com" });
		await backend
			.withIdentity({ email: "c@example.com" })
			.mutation(api.projects.create, { name: "P" });
		expect(seen).toContain("insert");
	} finally {
		triggers.registered.projects = previous;
	}
});

test("a registered trigger sees writes made through internalMutation", async () => {
	const seen: string[] = [];
	const previous = triggers.registered.tasks?.slice();
	triggers.register("tasks", (_context, change) => {
		seen.push(change.operation);
		return Promise.resolve();
	});
	try {
		const backend = convexTest(schema, modules);
		const projectId = await backend.run((context) =>
			context.db.insert("projects", { name: "P" })
		);
		await backend.run((context) =>
			context.db.insert("tasks", {
				title: "T",
				status: "backlog",
				assigneeIds: [],
				projectId,
			})
		);
		await backend.mutation(internal.projects.detachProjectTasks, {
			projectId,
		});
		expect(seen).toEqual(["update"]);
	} finally {
		triggers.registered.tasks = previous;
	}
});
