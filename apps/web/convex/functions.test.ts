// @vitest-environment edge-runtime
import { convexTest } from "convex-test";
import { expect, test } from "vitest";

import { someoneIn } from "../test-stubs/someoneIn.ts";

import { api, internal } from "./_generated/api";
import { triggers } from "./lib/functions.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

test("can(manage Tasks) refuses a member", async () => {
	const backend = convexTest(schema, modules);
	const member = await someoneIn("member").signsInTo(backend);
	await expect(
		member.mutation(api.projects.create, { name: "P" })
	).toBeRefusedAs("Forbidden");
});

test("can(manage Tasks) refuses a signed-out caller", async () => {
	const backend = convexTest(schema, modules);
	await expect(
		backend.mutation(api.projects.create, { name: "P" })
	).toBeRefusedAs("NotAuthenticated");
});

test("can(manage Tasks) injects the viewer", async () => {
	const backend = convexTest(schema, modules);
	const core = await someoneIn("core").signsInTo(backend);
	const id = await core.mutation(api.projects.create, { name: "P" });
	const row = await backend.run((context) => context.db.get(id));
	expect(row?.createdBy).toBe(core.id);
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
		const core = await someoneIn("core").signsInTo(backend);
		await core.mutation(api.projects.create, { name: "P" });
		expect(seen).toContain("insert");
	} finally {
		if (previous === undefined) delete triggers.registered.projects;
		else triggers.registered.projects = previous;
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
		if (previous === undefined) delete triggers.registered.tasks;
		else triggers.registered.tasks = previous;
	}
});

test("the permission table gates like the role builder it replaces", async () => {
	const backend = convexTest(schema, modules);
	const core = await someoneIn("core").signsInTo(backend);
	const staff = await someoneIn("staff").signsInTo(backend);
	await expect(core.query(api.tasks.list, {})).resolves.toEqual([]);
	await expect(staff.query(api.tasks.list, {})).toBeRefusedAs("Forbidden");
});

test("an action's gate refuses a caller outside the tiers", async () => {
	const backend = convexTest(schema, modules);
	const member = await someoneIn("member").signsInTo(backend);
	const board = await someoneIn("board").signsInTo(backend);
	const tiers = ["board", "admin"];
	await expect(
		member.query(internal.lib.functions.callerRefusal, { tiers })
	).resolves.toEqual({ type: "Forbidden" });
	await expect(
		board.query(internal.lib.functions.callerRefusal, { tiers })
	).resolves.toBeNull();
	await expect(
		backend.query(internal.lib.functions.callerRefusal, { tiers })
	).resolves.toEqual({ type: "NotAuthenticated" });
});
