// @vitest-environment edge-runtime
import { convexTest, type TestConvex } from "convex-test";
import { describe, expect, it, test } from "vitest";

import { activityRows, activityShapes } from "../test-stubs/activityRows.ts";
import { activityRowShape } from "../test-stubs/activityRowShape.ts";
import { runAndCollectLogs } from "../test-stubs/runAndCollectLogs.ts";

import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

async function seedBoard(backend: ReturnType<typeof convexTest>) {
	const boardId = await backend.run((context) =>
		context.db.insert("people", {
			email: "b@example.org",
			firstName: "B",
			lastName: "O",
			tier: "board",
			stage: "active",
			stageSince: Date.now(),
		})
	);
	return { board: backend.withIdentity({ email: "b@example.org" }), boardId };
}

async function seedAssignee(
	backend: ReturnType<typeof convexTest>
): Promise<Id<"people">> {
	return backend.run((context) =>
		context.db.insert("people", {
			email: "a@example.org",
			firstName: "A",
			lastName: "Z",
			tier: "board",
			stage: "active",
			stageSince: Date.now(),
		})
	);
}

test("create defaults to backlog + empty assignees, then list returns it", async () => {
	const backend = convexTest(schema, modules);
	const { board } = await seedBoard(backend);
	const id = await board.mutation(api.tasks.create, { title: "Ship it" });
	const tasks = await board.query(api.tasks.list, {});
	expect(tasks).toHaveLength(1);
	expect(tasks[0]).toMatchObject({
		_id: id,
		title: "Ship it",
		status: "backlog",
		assigneeIds: [],
	});
});

test("create with a null project stores no projectId", async () => {
	const backend = convexTest(schema, modules);
	const { board } = await seedBoard(backend);
	const id = await board.mutation(api.tasks.create, {
		title: "Loose task",
		projectId: null,
	});
	const stored = await backend.run((context) => context.db.get(id));
	expect(stored).toBeTruthy();
	expect(stored).not.toHaveProperty("projectId");
});

test("update patches status", async () => {
	const backend = convexTest(schema, modules);
	const { board } = await seedBoard(backend);
	const id = await board.mutation(api.tasks.create, { title: "Move me" });
	await board.mutation(api.tasks.update, { id, status: "in_progress" });
	const tasks = await board.query(api.tasks.list, {});
	expect(tasks[0].status).toBe("in_progress");
});

test("non-board is forbidden", async () => {
	const backend = convexTest(schema, modules);
	await backend.run(async (context) => {
		await context.db.insert("people", {
			email: "m@example.org",
			firstName: "M",
			lastName: "E",
			tier: "member",
			stage: "active",
			stageSince: Date.now(),
		});
	});
	const member = backend.withIdentity({ email: "m@example.org" });
	await expect(member.query(api.tasks.list, {})).rejects.toThrow(/Forbidden/);
});

async function taskAssignedRows(
	backend: ReturnType<typeof convexTest>
): Promise<Doc<"notifications">[]> {
	const rows = (await backend.run((context) =>
		context.db.query("notifications").take(10)
	)) as Doc<"notifications">[];
	return rows.filter((row) => row.kind === "taskAssigned");
}

test("create notifies a newly-assigned person", async () => {
	const backend = convexTest(schema, modules);
	const { board } = await seedBoard(backend);
	const assigneeId = await seedAssignee(backend);
	await runAndCollectLogs(backend, () =>
		board.mutation(api.tasks.create, {
			title: "Wire it",
			assigneeIds: [assigneeId],
		})
	);
	expect(await taskAssignedRows(backend)).toEqual([
		expect.objectContaining({ personId: assigneeId, body: "Wire it" }),
	]);
});

test("update notifies only the newly-added assignee", async () => {
	const backend = convexTest(schema, modules);
	const { board } = await seedBoard(backend);
	const assigneeId = await seedAssignee(backend);
	const id = await board.mutation(api.tasks.create, { title: "Grow it" });
	await runAndCollectLogs(backend, () =>
		board.mutation(api.tasks.update, { id, assigneeIds: [assigneeId] })
	);
	expect(await taskAssignedRows(backend)).toEqual([
		expect.objectContaining({ personId: assigneeId, body: "Grow it" }),
	]);
});

test("does not notify the actor for a self-assignment", async () => {
	const backend = convexTest(schema, modules);
	const { board, boardId } = await seedBoard(backend);
	await runAndCollectLogs(backend, () =>
		board.mutation(api.tasks.create, {
			title: "Mine",
			assigneeIds: [boardId],
		})
	);
	expect(await taskAssignedRows(backend)).toEqual([]);
});

test("the assignment notification deep-links to the task, not the board", async () => {
	const backend = convexTest(schema, modules);
	const { board } = await seedBoard(backend);
	const assigneeId = await seedAssignee(backend);
	const id = await board.mutation(api.tasks.create, {
		title: "Wire it",
		assigneeIds: [assigneeId],
	});
	const jobs = await backend.run((context) =>
		context.db.system.query("_scheduled_functions").collect()
	);
	expect(jobs).toEqual(
		expect.arrayContaining([
			expect.objectContaining({
				name: "notify/dispatch:run",
				args: [
					{
						kind: "taskAssigned",
						payload: {
							assigneeId,
							taskId: id,
							taskTitle: "Wire it",
						},
					},
				],
			}),
		])
	);
});

test("create and update reject an over-long title or description", async () => {
	const backend = convexTest(schema, modules);
	const { board } = await seedBoard(backend);
	await expect(
		board.mutation(api.tasks.create, { title: "t".repeat(201) })
	).rejects.toThrow(/FieldTooLong/);
	await expect(
		board.mutation(api.tasks.create, {
			title: "ok",
			description: "d".repeat(5001),
		})
	).rejects.toThrow(/FieldTooLong/);
	const id = await board.mutation(api.tasks.create, { title: "Fine" });
	await expect(
		board.mutation(api.tasks.update, { id, title: "t".repeat(201) })
	).rejects.toThrow(/FieldTooLong/);
	await expect(
		board.mutation(api.tasks.update, { id, description: "d".repeat(5001) })
	).rejects.toThrow(/FieldTooLong/);
});

describe("task text rules", () => {
	test("update refuses a blank title", async () => {
		const backend = convexTest(schema, modules);
		const { board } = await seedBoard(backend);
		const id = await board.mutation(api.tasks.create, { title: "Keep" });
		await expect(
			board.mutation(api.tasks.update, { id, title: "   " })
		).rejects.toThrow("Add a title.");
		const row = await backend.run(async (context) => context.db.get(id));
		expect(row?.title).toBe("Keep");
	});

	test("create refuses a blank title", async () => {
		const backend = convexTest(schema, modules);
		const { board } = await seedBoard(backend);
		await expect(
			board.mutation(api.tasks.create, { title: " " })
		).rejects.toThrow("Add a title.");
	});

	test("update with a blank description removes it", async () => {
		const backend = convexTest(schema, modules);
		const { board } = await seedBoard(backend);
		const id = await board.mutation(api.tasks.create, {
			title: "Describe",
			description: "details",
		});
		await board.mutation(api.tasks.update, { id, description: "  " });
		const row = await backend.run(async (context) => context.db.get(id));
		expect("description" in (row ?? {})).toBe(false);
	});

	test("update stores a padded title trimmed", async () => {
		const backend = convexTest(schema, modules);
		const { board } = await seedBoard(backend);
		const id = await board.mutation(api.tasks.create, { title: "Old" });
		await board.mutation(api.tasks.update, { id, title: "  T  " });
		const row = await backend.run(async (context) => context.db.get(id));
		expect(row?.title).toBe("T");
	});
});

async function seedProject(backend: TestConvex<typeof schema>) {
	return backend.run((context) =>
		context.db.insert("projects", { name: "Launch" })
	);
}

describe("task activity log", () => {
	it("create with a project logs task.created with the project as related", async () => {
		const backend = convexTest(schema, modules);
		const { board, boardId } = await seedBoard(backend);
		const projectId = await seedProject(backend);
		const id = await board.mutation(api.tasks.create, {
			title: "Ship it",
			projectId,
		});
		expect(await activityShapes(backend)).toEqual([
			{
				kind: "task.created",
				actor: "person",
				actorId: boardId,
				personId: undefined,
				entity: `tasks:${id}`,
				related: `projects:${projectId}`,
				label: "Ship it",
				details: { type: "none" },
			},
		]);
	});

	it("create without a project logs no related key", async () => {
		const backend = convexTest(schema, modules);
		const { board, boardId } = await seedBoard(backend);
		const id = await board.mutation(api.tasks.create, { title: "Loose" });
		const rows = await activityRows(backend);
		expect(rows.map((row) => activityRowShape(row))).toEqual([
			{
				kind: "task.created",
				actor: "person",
				actorId: boardId,
				personId: undefined,
				entity: `tasks:${id}`,
				related: undefined,
				label: "Loose",
				details: { type: "none" },
			},
		]);
	});

	it("one changed field logs task.updated with its values", async () => {
		const backend = convexTest(schema, modules);
		const { board, boardId } = await seedBoard(backend);
		const id = await board.mutation(api.tasks.create, { title: "Ship it" });
		await board.mutation(api.tasks.update, { id, status: "done" });
		const rows = await activityRows(backend);
		expect(rows.slice(1).map((row) => activityRowShape(row))).toEqual([
			{
				kind: "task.updated",
				actor: "person",
				actorId: boardId,
				personId: undefined,
				entity: `tasks:${id}`,
				related: undefined,
				label: "Ship it",
				details: {
					type: "fieldEdit",
					field: "status",
					before: "backlog",
					after: "done",
				},
			},
		]);
	});

	it("several changed fields log their names, and the label is the new title", async () => {
		const backend = convexTest(schema, modules);
		const { board } = await seedBoard(backend);
		const id = await board.mutation(api.tasks.create, { title: "Ship it" });
		await board.mutation(api.tasks.update, {
			id,
			title: "Ship it now",
			status: "in_progress",
		});
		const rows = await activityRows(backend);
		expect(rows[1]).toMatchObject({
			kind: "task.updated",
			label: "Ship it now",
			details: { type: "fields" },
		});
		const details = rows[1]?.details;
		expect(
			details.type === "fields" ? [...details.fields].sort() : null
		).toEqual(["status", "title"]);
	});

	it("an assignee change logs the field with no person ids", async () => {
		const backend = convexTest(schema, modules);
		const { board } = await seedBoard(backend);
		const assigneeId = await backend.run((context) =>
			context.db.insert("people", {
				email: "a@example.org",
				firstName: "A",
				lastName: "Z",
				tier: "board",
				stage: "active",
				stageSince: Date.now(),
			})
		);
		const id = await board.mutation(api.tasks.create, { title: "Ship it" });
		await board.mutation(api.tasks.update, {
			id,
			assigneeIds: [assigneeId],
		});
		const rows = await activityRows(backend);
		expect(rows[1]?.details).toEqual({
			type: "fieldEdit",
			field: "assigneeIds",
		});
	});

	it("an update that changes nothing writes no row", async () => {
		const backend = convexTest(schema, modules);
		const { board } = await seedBoard(backend);
		const id = await board.mutation(api.tasks.create, { title: "Ship it" });
		await board.mutation(api.tasks.update, { id, status: "backlog" });
		expect(await activityRows(backend)).toHaveLength(1);
	});

	it("remove logs task.removed with the title and project read before the delete", async () => {
		const backend = convexTest(schema, modules);
		const { board, boardId } = await seedBoard(backend);
		const projectId = await seedProject(backend);
		const id = await board.mutation(api.tasks.create, {
			title: "Ship it",
			projectId,
		});
		await board.mutation(api.tasks.remove, { id });
		const rows = await activityRows(backend);
		expect(rows.slice(1).map((row) => activityRowShape(row))).toEqual([
			{
				kind: "task.removed",
				actor: "person",
				actorId: boardId,
				personId: undefined,
				entity: `tasks:${id}`,
				related: `projects:${projectId}`,
				label: "Ship it",
				details: { type: "none" },
			},
		]);
	});
	it("updateMany logs one task.updated row per task that changed", async () => {
		const backend = convexTest(schema, modules);
		const { board, boardId } = await seedBoard(backend);
		const first = await board.mutation(api.tasks.create, { title: "One" });
		const second = await board.mutation(api.tasks.create, { title: "Two" });
		const finished = await board.mutation(api.tasks.create, {
			title: "Done already",
			status: "done",
		});
		await board.mutation(api.tasks.updateMany, {
			ids: [first, second, finished],
			status: "done",
		});
		const shapes = await activityShapes(backend);
		const rows = shapes.slice(3);
		expect(rows).toEqual([
			{
				kind: "task.updated",
				actor: "person",
				actorId: boardId,
				personId: undefined,
				entity: `tasks:${first}`,
				related: undefined,
				label: "One",
				details: {
					type: "fieldEdit",
					field: "status",
					before: "backlog",
					after: "done",
				},
			},
			{
				kind: "task.updated",
				actor: "person",
				actorId: boardId,
				personId: undefined,
				entity: `tasks:${second}`,
				related: undefined,
				label: "Two",
				details: {
					type: "fieldEdit",
					field: "status",
					before: "backlog",
					after: "done",
				},
			},
		]);
	});

	it("removeMany logs one task.removed row per deleted task", async () => {
		const backend = convexTest(schema, modules);
		const { board, boardId } = await seedBoard(backend);
		const projectId = await seedProject(backend);
		const first = await board.mutation(api.tasks.create, {
			title: "One",
			projectId,
		});
		const second = await board.mutation(api.tasks.create, { title: "Two" });
		await board.mutation(api.tasks.removeMany, { ids: [first, second] });
		const shapes = await activityShapes(backend);
		const rows = shapes.slice(2);
		expect(rows).toEqual([
			{
				kind: "task.removed",
				actor: "person",
				actorId: boardId,
				personId: undefined,
				entity: `tasks:${first}`,
				related: `projects:${projectId}`,
				label: "One",
				details: { type: "none" },
			},
			{
				kind: "task.removed",
				actor: "person",
				actorId: boardId,
				personId: undefined,
				entity: `tasks:${second}`,
				related: undefined,
				label: "Two",
				details: { type: "none" },
			},
		]);
	});
	it("moving a task to another project logs the new project as related", async () => {
		const backend = convexTest(schema, modules);
		const { board } = await seedBoard(backend);
		const from = await seedProject(backend);
		const to = await backend.run((context) =>
			context.db.insert("projects", { name: "Next" })
		);
		const id = await board.mutation(api.tasks.create, {
			title: "Ship it",
			projectId: from,
		});
		await board.mutation(api.tasks.update, { id, projectId: to });
		const rows = await activityRows(backend);
		expect(rows[1]).toMatchObject({
			kind: "task.updated",
			related: `projects:${to}`,
			details: { type: "fieldEdit", field: "projectId" },
		});
	});

	it("clearing a task's project logs the old project as related", async () => {
		const backend = convexTest(schema, modules);
		const { board } = await seedBoard(backend);
		const from = await seedProject(backend);
		const id = await board.mutation(api.tasks.create, {
			title: "Ship it",
			projectId: from,
		});
		await board.mutation(api.tasks.update, { id, projectId: null });
		const rows = await activityRows(backend);
		expect(rows[1]).toMatchObject({
			kind: "task.updated",
			related: `projects:${from}`,
		});
	});

	it("a second remove of a gone task writes no row", async () => {
		const backend = convexTest(schema, modules);
		const { board } = await seedBoard(backend);
		const id = await board.mutation(api.tasks.create, { title: "Ship it" });
		await board.mutation(api.tasks.remove, { id });
		await board.mutation(api.tasks.remove, { id });
		const rows = await activityRows(backend);
		expect(rows.filter((row) => row.kind === "task.removed")).toHaveLength(
			1
		);
	});

	it("removeMany skips an id already gone and logs only the rest", async () => {
		const backend = convexTest(schema, modules);
		const { board, boardId } = await seedBoard(backend);
		const gone = await board.mutation(api.tasks.create, { title: "Gone" });
		const live = await board.mutation(api.tasks.create, { title: "Live" });
		await board.mutation(api.tasks.remove, { id: gone });
		await board.mutation(api.tasks.removeMany, { ids: [gone, live] });
		const shapes = await activityShapes(backend);
		expect(shapes.slice(3)).toEqual([
			{
				kind: "task.removed",
				actor: "person",
				actorId: boardId,
				personId: undefined,
				entity: `tasks:${live}`,
				related: undefined,
				label: "Live",
				details: { type: "none" },
			},
		]);
	});
});
