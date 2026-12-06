import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");
const DAY = 86_400_000;

type Backend = ReturnType<typeof convexTest>;

async function insertPerson(
	backend: Backend,
	email: string,
	tier: Doc<"people">["tier"]
): Promise<Id<"people">> {
	return backend.run((context) =>
		context.db.insert("people", {
			email,
			firstName: email.split("@")[0] ?? "x",
			lastName: "Example",
			tier,
			stage: "active",
			stageSince: Date.now(),
		})
	);
}

async function seed(backend: Backend) {
	await insertPerson(backend, "boss@example.com", "board");
	return {
		asBoard: backend.withIdentity({ email: "boss@example.com" }),
		adminId: await insertPerson(backend, "ada@example.com", "admin"),
		memberId: await insertPerson(backend, "max@example.com", "member"),
	};
}

describe("task assignees", () => {
	it("accepts an admin and rejects a member on create", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard, adminId, memberId } = await seed(backend);
		await asBoard.mutation(api.tasks.create, {
			title: "Ok",
			assigneeIds: [adminId],
		});
		await expect(
			asBoard.mutation(api.tasks.create, {
				title: "No",
				assigneeIds: [memberId],
			})
		).rejects.toThrow(/AssigneeNotEligible/);
		const tasks = await backend.run((context) =>
			context.db.query("tasks").collect()
		);
		expect(tasks.map((task) => task.title)).toEqual(["Ok"]);
	});

	it("rejects a board-tier assignee whose access has ended", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard } = await seed(backend);
		const lapsedId = await backend.run((context) =>
			context.db.insert("people", {
				email: "old@example.com",
				firstName: "Old",
				lastName: "Example",
				tier: "board",
				stage: "active",
				stageSince: Date.now(),
				accessUntil: Date.now() - DAY,
			})
		);
		await expect(
			asBoard.mutation(api.tasks.create, {
				title: "Lapsed",
				assigneeIds: [lapsedId],
			})
		).rejects.toThrow(/AssigneeNotEligible/);
		const tasks = await backend.run((context) =>
			context.db.query("tasks").collect()
		);
		expect(tasks).toEqual([]);
	});

	it("rejects an added staff assignee on update", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard } = await seed(backend);
		const staffId = await insertPerson(backend, "sam@example.com", "staff");
		const id = await asBoard.mutation(api.tasks.create, { title: "T" });
		await expect(
			asBoard.mutation(api.tasks.update, { id, assigneeIds: [staffId] })
		).rejects.toThrow(/AssigneeNotEligible/);
		const task = await backend.run((context) => context.db.get(id));
		expect(task?.assigneeIds).toEqual([]);
	});

	it("refuses to update a task that no longer exists", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard, adminId } = await seed(backend);
		const id = await asBoard.mutation(api.tasks.create, { title: "Gone" });
		await backend.run((context) => context.db.delete(id));
		await expect(
			asBoard.mutation(api.tasks.update, { id, assigneeIds: [adminId] })
		).rejects.toThrow(/TaskNotFound/);
	});

	it("still saves a task whose unchanged assignee is no longer eligible", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard, adminId, memberId } = await seed(backend);
		const id = await backend.run((context) =>
			context.db.insert("tasks", {
				title: "Old",
				status: "backlog",
				assigneeIds: [memberId],
			})
		);
		await asBoard.mutation(api.tasks.update, {
			id,
			title: "Renamed",
			assigneeIds: [memberId, adminId],
		});
		const task = await backend.run((context) => context.db.get(id));
		expect(task?.title).toBe("Renamed");
		expect(task?.assigneeIds).toEqual([memberId, adminId]);
	});
});

describe("project leaders", () => {
	it("accepts an admin and rejects a member on create", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard, adminId, memberId } = await seed(backend);
		await asBoard.mutation(api.projects.create, {
			name: "Ok",
			leaderId: adminId,
		});
		await expect(
			asBoard.mutation(api.projects.create, {
				name: "No",
				leaderId: memberId,
			})
		).rejects.toThrow(/LeaderNotEligible/);
	});

	it("keeps an unchanged leader, rejects a new ineligible one, allows clearing", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard, memberId } = await seed(backend);
		const formerId = await insertPerson(
			backend,
			"fay@example.com",
			"former"
		);
		const id = await backend.run((context) =>
			context.db.insert("projects", { name: "P", leaderId: memberId })
		);
		await asBoard.mutation(api.projects.update, {
			id,
			name: "P2",
			leaderId: memberId,
		});
		await expect(
			asBoard.mutation(api.projects.update, { id, leaderId: formerId })
		).rejects.toThrow(/LeaderNotEligible/);
		await asBoard.mutation(api.projects.update, { id, leaderId: null });
		const project = await backend.run((context) => context.db.get(id));
		expect(project?.name).toBe("P2");
		expect(project?.leaderId).toBeUndefined();
	});
});
