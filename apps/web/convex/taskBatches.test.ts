import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { TASK_BATCH_MAX } from "./lib/constants.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

async function seed(backend: ReturnType<typeof convexTest>, count: number) {
	const ids = await backend.run(async (context) => {
		await context.db.insert("people", {
			email: "boss@example.com",
			firstName: "Boss",
			lastName: "Example",
			tier: "board",
			stage: "active",
			stageSince: Date.now(),
		});
		const out: Id<"tasks">[] = [];
		for (let index = 0; index < count; index++)
			out.push(
				await context.db.insert("tasks", {
					title: `T${String(index)}`,
					status: "backlog",
					assigneeIds: [],
				})
			);
		return out;
	});
	return {
		ids,
		asBoard: backend.withIdentity({ email: "boss@example.com" }),
	};
}

type Tester = ReturnType<typeof convexTest>;

async function statuses(backend: Tester): Promise<string[]> {
	const tasks = (await backend.run((context) =>
		context.db.query("tasks").collect()
	)) as Doc<"tasks">[];
	return tasks.map((task) => task.status);
}

describe("tasks.updateMany", () => {
	it("moves every task in one call", async () => {
		const backend = convexTest(schema, modules);
		const { ids, asBoard } = await seed(backend, 3);
		await asBoard.mutation(api.tasks.updateMany, { ids, status: "done" });
		expect(await statuses(backend)).toEqual(["done", "done", "done"]);
	});

	it("writes nothing when one task is gone", async () => {
		const backend = convexTest(schema, modules);
		const { ids, asBoard } = await seed(backend, 2);
		await backend.run((context) => context.db.delete(ids[1]));
		await expect(
			asBoard.mutation(api.tasks.updateMany, { ids, status: "done" })
		).rejects.toThrow(/TaskNotFound/);
		expect(await statuses(backend)).toEqual(["backlog"]);
	});

	it("refuses duplicates and more than the bound", async () => {
		const backend = convexTest(schema, modules);
		const { ids, asBoard } = await seed(backend, TASK_BATCH_MAX + 1);
		await expect(
			asBoard.mutation(api.tasks.updateMany, {
				ids: [ids[0], ids[0]],
				status: "done",
			})
		).rejects.toThrow(/BatchDuplicateIds/);
		await expect(
			asBoard.mutation(api.tasks.updateMany, { ids, status: "done" })
		).rejects.toThrow(/BatchTooLarge/);
		const after = await statuses(backend);
		expect(after.every((status) => status === "backlog")).toBe(true);
	});
});

describe("tasks.removeMany", () => {
	it("deletes every task, skipping one already gone", async () => {
		const backend = convexTest(schema, modules);
		const { ids, asBoard } = await seed(backend, 3);
		await backend.run((context) => context.db.delete(ids[0]));
		await asBoard.mutation(api.tasks.removeMany, { ids });
		expect(await statuses(backend)).toEqual([]);
	});

	it("refuses duplicate ids and deletes nothing", async () => {
		const backend = convexTest(schema, modules);
		const { ids, asBoard } = await seed(backend, 2);
		await expect(
			asBoard.mutation(api.tasks.removeMany, { ids: [ids[0], ids[0]] })
		).rejects.toThrow(/BatchDuplicateIds/);
		expect(await statuses(backend)).toHaveLength(2);
	});

	it("deletes nothing over the bound", async () => {
		const backend = convexTest(schema, modules);
		const { ids, asBoard } = await seed(backend, TASK_BATCH_MAX + 1);
		await expect(
			asBoard.mutation(api.tasks.removeMany, { ids })
		).rejects.toThrow(/BatchTooLarge/);
		expect(await statuses(backend)).toHaveLength(TASK_BATCH_MAX + 1);
	});
});
