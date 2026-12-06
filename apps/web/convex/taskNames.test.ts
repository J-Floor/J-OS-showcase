import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

describe("task and project names", () => {
	it("names assignees and leaders, including people who left the board", async () => {
		const backend = convexTest(schema, modules);
		await backend.run(async (context) => {
			await context.db.insert("people", {
				email: "boss@example.com",
				firstName: "Boss",
				lastName: "Example",
				tier: "board",
				stage: "active",
				stageSince: Date.now(),
			});
			const ada = await context.db.insert("people", {
				email: "ada@example.com",
				firstName: "Ada",
				lastName: "Admin",
				tier: "admin",
				stage: "active",
				stageSince: Date.now(),
			});
			const olga = await context.db.insert("people", {
				email: "old@example.com",
				firstName: "Olga",
				lastName: "Former",
				tier: "former",
				stage: "active",
				stageSince: Date.now(),
			});
			const gone = await context.db.insert("people", {
				email: "gone@example.com",
				firstName: "Gone",
				lastName: "Person",
				tier: "board",
				stage: "active",
				stageSince: Date.now(),
			});
			await context.db.delete(gone);
			await context.db.insert("tasks", {
				title: "T",
				status: "backlog",
				assigneeIds: [olga, gone, ada],
			});
			await context.db.insert("projects", { name: "P", leaderId: olga });
			await context.db.insert("projects", { name: "Unled" });
			await context.db.insert("projects", {
				name: "Deleted",
				leaderId: gone,
			});
		});
		const asBoard = backend.withIdentity({ email: "boss@example.com" });
		const [task] = await asBoard.query(api.tasks.list, {});
		expect(task.assigneeNames).toEqual(["Olga Former", "Ada Admin"]);
		const projects = await asBoard.query(api.projects.list, {});
		function named(name: string) {
			return projects.find((project) => project.name === name);
		}
		expect(named("P")?.leaderName).toBe("Olga Former");
		expect(named("Unled")?.leaderName).toBeUndefined();
		expect(named("Deleted")?.leaderName).toBeUndefined();
	});
});
