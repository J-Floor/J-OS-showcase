// @vitest-environment edge-runtime
import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, test, vi } from "vitest";

import { activityRows, activityShapes } from "../test-stubs/activityRows.ts";
import { activityRowShape } from "../test-stubs/activityRowShape.ts";
import { runAndCollectLogs } from "../test-stubs/runAndCollectLogs.ts";
import { scheduledJobs } from "../test-stubs/scheduledJobs.ts";

import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

async function board(backend: ReturnType<typeof convexTest>) {
	await backend.run(async (context) => {
		await context.db.insert("people", {
			email: "b@example.org",
			firstName: "B",
			lastName: "O",
			tier: "board",
			stage: "active",
			stageSince: Date.now(),
		});
	});
	return backend.withIdentity({ email: "b@example.org" });
}

async function seedLeader(
	backend: ReturnType<typeof convexTest>
): Promise<Id<"people">> {
	return backend.run((context) =>
		context.db.insert("people", {
			email: "lead@example.org",
			firstName: "L",
			lastName: "D",
			tier: "board",
			stage: "active",
			stageSince: Date.now(),
		})
	);
}

async function insertProject(
	backend: ReturnType<typeof convexTest>,
	name: string
): Promise<Id<"projects">> {
	return backend.run((context) => context.db.insert("projects", { name }));
}

async function insertTasks(
	backend: ReturnType<typeof convexTest>,
	projectId: Id<"projects">,
	count: number
): Promise<void> {
	await backend.run(async (context) => {
		for (let index = 0; index < count; index++) {
			await context.db.insert("tasks", {
				title: `Task ${index}`,
				status: "backlog",
				assigneeIds: [],
				projectId,
			});
		}
	});
}

async function taskCount(
	backend: TestConvex<typeof schema>,
	projectId: Id<"projects">
): Promise<number> {
	const rows = await backend.run((context) =>
		context.db
			.query("tasks")
			.withIndex("by_project", (range) =>
				range.eq("projectId", projectId)
			)
			.collect()
	);
	return rows.length;
}

/** convex-test records a scheduled job when it is queued (see
 *  convex/AGENTS.md), so its name and args prove which function was queued. */
async function detachJobs(backend: ReturnType<typeof convexTest>) {
	const jobs = await scheduledJobs(backend);
	return jobs.filter((job) => job.name === "projects:detachProjectTasks");
}

test("create + list", async () => {
	const backend = convexTest(schema, modules);
	const asBoard = await board(backend);
	const id = await asBoard.mutation(api.projects.create, { name: "Launch" });
	const list = await asBoard.query(api.projects.list, {});
	expect(list).toHaveLength(1);
	expect(list[0]).toMatchObject({ _id: id, name: "Launch" });
});

test("rejects start date after end date on create and update", async () => {
	const backend = convexTest(schema, modules);
	const asBoard = await board(backend);
	const start = Date.parse("2026-06-10");
	const end = Date.parse("2026-06-05");
	await expect(
		asBoard.mutation(api.projects.create, {
			name: "Bad",
			startDate: start,
			endDate: end,
		})
	).rejects.toThrow(/ProjectDatesOutOfOrder/);

	// A valid project (start 06-05 ≤ end 06-10), then an update pushing the start
	// past the end is rejected.
	const id = await asBoard.mutation(api.projects.create, {
		name: "Ok",
		startDate: end,
		endDate: start,
	});
	await expect(
		asBoard.mutation(api.projects.update, {
			id,
			startDate: Date.parse("2026-06-20"),
		})
	).rejects.toThrow(/ProjectDatesOutOfOrder/);
});

async function projectAssignedRows(
	backend: ReturnType<typeof convexTest>
): Promise<Doc<"notifications">[]> {
	const rows = (await backend.run((context) =>
		context.db.query("notifications").take(10)
	)) as Doc<"notifications">[];
	return rows.filter((row) => row.kind === "projectAssigned");
}

test("create with a null leader stores no leaderId", async () => {
	const backend = convexTest(schema, modules);
	const asBoard = await board(backend);
	const id = await asBoard.mutation(api.projects.create, {
		name: "Orbit",
		leaderId: null,
	});
	const stored = await backend.run((context) => context.db.get(id));
	expect(stored).toBeTruthy();
	expect(stored).not.toHaveProperty("leaderId");
});

test("notifies a leader assigned on create", async () => {
	const backend = convexTest(schema, modules);
	const asBoard = await board(backend);
	const leaderId = await seedLeader(backend);
	await runAndCollectLogs(backend, () =>
		asBoard.mutation(api.projects.create, { name: "Apollo", leaderId })
	);
	expect(await projectAssignedRows(backend)).toEqual([
		expect.objectContaining({ personId: leaderId, body: "Apollo" }),
	]);
});

test("notifies a leader newly set on update", async () => {
	const backend = convexTest(schema, modules);
	const asBoard = await board(backend);
	const leaderId = await seedLeader(backend);
	const id = await asBoard.mutation(api.projects.create, { name: "Gemini" });
	await runAndCollectLogs(backend, () =>
		asBoard.mutation(api.projects.update, { id, leaderId })
	);
	expect(await projectAssignedRows(backend)).toEqual([
		expect.objectContaining({ personId: leaderId, body: "Gemini" }),
	]);
});

describe("remove", () => {
	// convex-test arms each scheduled job with a timer. A fake one keeps the
	// detach from running mid-test, so the test drives each batch itself.
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ["setTimeout"] });
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	test("deletes the project at once and detaches its tasks in a scheduled job", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await board(backend);
		const pid = await asBoard.mutation(api.projects.create, { name: "P" });
		const tid = await asBoard.mutation(api.tasks.create, {
			title: "T",
			projectId: pid,
		});

		await asBoard.mutation(api.projects.remove, { id: pid });

		expect(await asBoard.query(api.projects.list, {})).toEqual([]);
		const jobs = await detachJobs(backend);
		expect(jobs).toHaveLength(1);
		expect(jobs[0].args).toEqual([{ projectId: pid }]);

		await backend.mutation(internal.projects.detachProjectTasks, {
			projectId: pid,
		});
		const tasks = await asBoard.query(api.tasks.list, {});
		expect(
			tasks.find((task: { _id: string }) => task._id === tid)?.projectId
		).toBeUndefined();
	});

	test("does nothing for a project that is already gone", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await board(backend);
		const pid = await asBoard.mutation(api.projects.create, { name: "P" });
		await asBoard.mutation(api.projects.remove, { id: pid });
		await expect(
			asBoard.mutation(api.projects.remove, { id: pid })
		).resolves.toBeNull();
		expect(await detachJobs(backend)).toHaveLength(1);
	});

	test("detaches more than one batch of tasks, and no other project's", async () => {
		const backend = convexTest(schema, modules);
		const pid = await insertProject(backend, "Big");
		const otherId = await insertProject(backend, "Other");
		// One more than a batch of 200, so the first run must hand on.
		await insertTasks(backend, pid, 201);
		await insertTasks(backend, otherId, 1);

		await backend.mutation(internal.projects.detachProjectTasks, {
			projectId: pid,
		});

		expect(await taskCount(backend, pid)).toBe(1);
		const handedOn = await detachJobs(backend);
		expect(handedOn).toHaveLength(1);
		expect(handedOn[0].args).toEqual([{ projectId: pid }]);

		// The rescheduled run, driven by hand: a short batch ends the chain.
		await backend.mutation(internal.projects.detachProjectTasks, {
			projectId: pid,
		});

		expect(await taskCount(backend, pid)).toBe(0);
		expect(await detachJobs(backend)).toHaveLength(1);
		expect(await taskCount(backend, otherId)).toBe(1);
	});
});

test("the leader email deep-links to the project, not the timeline", async () => {
	const backend = convexTest(schema, modules);
	const asBoard = await board(backend);
	const leaderId = await seedLeader(backend);
	const id = await asBoard.mutation(api.projects.create, {
		name: "Apollo",
		leaderId,
	});
	const jobs = await scheduledJobs(backend);
	expect(jobs).toEqual(
		expect.arrayContaining([
			expect.objectContaining({
				name: "notify/dispatch:run",
				args: [
					{
						kind: "projectAssigned",
						payload: {
							leaderId,
							projectId: id,
							projectName: "Apollo",
						},
					},
				],
			}),
		])
	);
});

test("create and update reject an over-long name or description", async () => {
	const backend = convexTest(schema, modules);
	const asBoard = await board(backend);
	await expect(
		asBoard.mutation(api.projects.create, { name: "n".repeat(201) })
	).rejects.toThrow(/FieldTooLong/);
	await expect(
		asBoard.mutation(api.projects.create, {
			name: "ok",
			description: "d".repeat(5001),
		})
	).rejects.toThrow(/FieldTooLong/);
	const id = await asBoard.mutation(api.projects.create, { name: "Fine" });
	await expect(
		asBoard.mutation(api.projects.update, { id, name: "n".repeat(201) })
	).rejects.toThrow(/FieldTooLong/);
	await expect(
		asBoard.mutation(api.projects.update, {
			id,
			description: "d".repeat(5001),
		})
	).rejects.toThrow(/FieldTooLong/);
});

describe("project text rules", () => {
	test("update refuses a blank name", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await board(backend);
		const id = await asBoard.mutation(api.projects.create, {
			name: "Keep",
		});
		await expect(
			asBoard.mutation(api.projects.update, { id, name: "   " })
		).rejects.toThrow("Add a project name.");
		const row = await backend.run(async (context) => context.db.get(id));
		expect(row?.name).toBe("Keep");
	});

	test("create refuses a blank name", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await board(backend);
		await expect(
			asBoard.mutation(api.projects.create, { name: " " })
		).rejects.toThrow("Add a project name.");
	});

	test("update with a blank description removes it", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await board(backend);
		const id = await asBoard.mutation(api.projects.create, {
			name: "Describe",
			description: "details",
		});
		await asBoard.mutation(api.projects.update, { id, description: "  " });
		const row = await backend.run(async (context) => context.db.get(id));
		expect("description" in (row ?? {})).toBe(false);
	});

	test("update stores a padded name trimmed", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await board(backend);
		const id = await asBoard.mutation(api.projects.create, { name: "Old" });
		await asBoard.mutation(api.projects.update, { id, name: "  P  " });
		const row = await backend.run(async (context) => context.db.get(id));
		expect(row?.name).toBe("P");
	});

	test("one patch can move both dates when the new pair is in order", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await board(backend);
		const id = await insertProject(backend, "Dated");
		await backend.run(async (context) =>
			context.db.patch(id, { startDate: 10, endDate: 20 })
		);
		await asBoard.mutation(api.projects.update, {
			id,
			startDate: 30,
			endDate: 40,
		});
		const row = await backend.run(async (context) => context.db.get(id));
		expect(row?.startDate).toBe(30);
		expect(row?.endDate).toBe(40);
	});
});

describe("project activity log", () => {
	const BOARD_EMAIL = "b@example.org";

	async function seedBoardWithId(backend: TestConvex<typeof schema>) {
		const boardId = await backend.run((context) =>
			context.db.insert("people", {
				email: BOARD_EMAIL,
				firstName: "B",
				lastName: "O",
				tier: "board",
				stage: "active",
				stageSince: Date.now(),
			})
		);
		return { board: backend.withIdentity({ email: BOARD_EMAIL }), boardId };
	}

	it("create logs project.created with the name as label", async () => {
		const backend = convexTest(schema, modules);
		const { board: asBoard, boardId } = await seedBoardWithId(backend);
		const id = await asBoard.mutation(api.projects.create, {
			name: "Launch",
		});
		expect(await activityShapes(backend)).toEqual([
			{
				kind: "project.created",
				actor: "person",
				actorId: boardId,
				personId: undefined,
				entity: `projects:${id}`,
				related: undefined,
				label: "Launch",
				details: { type: "none" },
			},
		]);
	});

	it("one changed field logs project.updated with its values", async () => {
		const backend = convexTest(schema, modules);
		const { board: asBoard, boardId } = await seedBoardWithId(backend);
		const id = await asBoard.mutation(api.projects.create, {
			name: "Launch",
		});
		await asBoard.mutation(api.projects.update, { id, name: "Launch 2" });
		const rows = await activityRows(backend);
		expect(rows.slice(1).map((row) => activityRowShape(row))).toEqual([
			{
				kind: "project.updated",
				actor: "person",
				actorId: boardId,
				personId: undefined,
				entity: `projects:${id}`,
				related: undefined,
				label: "Launch 2",
				details: {
					type: "fieldEdit",
					field: "name",
					before: "Launch",
					after: "Launch 2",
				},
			},
		]);
	});

	it("several changed fields log their names only", async () => {
		const backend = convexTest(schema, modules);
		const { board: asBoard } = await seedBoardWithId(backend);
		const id = await asBoard.mutation(api.projects.create, {
			name: "Launch",
		});
		await asBoard.mutation(api.projects.update, {
			id,
			name: "Launch 2",
			startDate: Date.parse("2026-06-01"),
		});
		const rows = await activityRows(backend);
		expect(rows[1]?.details).toEqual({
			type: "fields",
			fields: ["name", "startDate"],
		});
	});

	it("an update that changes nothing writes no row", async () => {
		const backend = convexTest(schema, modules);
		const { board: asBoard } = await seedBoardWithId(backend);
		const id = await asBoard.mutation(api.projects.create, {
			name: "Launch",
		});
		await asBoard.mutation(api.projects.update, { id, name: "Launch" });
		expect(await activityRows(backend)).toHaveLength(1);
	});

	it("remove logs project.removed with the name read before the delete", async () => {
		const backend = convexTest(schema, modules);
		const { board: asBoard, boardId } = await seedBoardWithId(backend);
		const id = await asBoard.mutation(api.projects.create, {
			name: "Launch",
		});
		await asBoard.mutation(api.projects.remove, { id });
		const rows = await activityRows(backend);
		expect(rows.slice(1).map((row) => activityRowShape(row))).toEqual([
			{
				kind: "project.removed",
				actor: "person",
				actorId: boardId,
				personId: undefined,
				entity: `projects:${id}`,
				related: undefined,
				label: "Launch",
				details: { type: "none" },
			},
		]);
	});

	it("a second remove of a gone project writes no row", async () => {
		const backend = convexTest(schema, modules);
		const { board: asBoard } = await seedBoardWithId(backend);
		const id = await asBoard.mutation(api.projects.create, {
			name: "Launch",
		});
		await asBoard.mutation(api.projects.remove, { id });
		await asBoard.mutation(api.projects.remove, { id });
		const rows = await activityRows(backend);
		const removed = rows.filter((row) => row.kind === "project.removed");
		expect(removed).toHaveLength(1);
	});
	it("a leader change logs the field name only, never the person id", async () => {
		const backend = convexTest(schema, modules);
		const { board: asBoard } = await seedBoardWithId(backend);
		const leaderId = await seedLeader(backend);
		const id = await asBoard.mutation(api.projects.create, {
			name: "Launch",
		});
		await asBoard.mutation(api.projects.update, { id, leaderId });
		const rows = await activityRows(backend);
		expect(rows[1]?.details).toEqual({
			type: "fieldEdit",
			field: "leaderId",
		});
	});
});
