import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { internal } from "./_generated/api";
import type { MutationCtx } from "./_generated/server";
import { PERK_CATEGORIES } from "./lib/perks.ts";
import { MIGRATE_BATCH } from "./migrateLogs.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

async function seedPerson(context: MutationCtx, email: string) {
	return context.db.insert("people", {
		email,
		firstName: "Ada",
		lastName: "Example",
		tier: "board",
		stage: "active",
		stageSince: 0,
	});
}

async function counts(backend: ReturnType<typeof convexTest>) {
	return backend.run(async (context) => {
		const events = await context.db.query("personEvents").collect();
		const doors = await context.db.query("doorLog").collect();
		const activity = await context.db.query("activityLog").collect();
		return {
			events: events.length,
			doors: doors.length,
			activity: activity.length,
		};
	});
}

async function jobs(backend: ReturnType<typeof convexTest>) {
	const all = await backend.run((context) =>
		context.db.system.query("_scheduled_functions").collect()
	);
	return all.filter((job) => job.name === "migrateLogs:migrateLogs");
}

describe("migrateLogs", () => {
	it("dry run reports counts and failures and changes nothing", async () => {
		const backend = convexTest(schema, modules);
		const personId = await backend.run((context) =>
			seedPerson(context, "ada@example.com")
		);
		await backend.run(async (context) => {
			await context.db.insert("personEvents", {
				personId,
				at: 1,
				kind: "wifi",
			});
			await context.db.insert("personEvents", {
				personId,
				at: 2,
				kind: "transition",
			});
			await context.db.insert("doorLog", {
				at: 3,
				operation: "lock",
				trigger: "app",
				email: "ada@example.com",
				name: "Ada Example",
				lockNames: ["Front door"],
				outcome: "ok",
			});
		});
		const before = await counts(backend);
		const events = await backend.mutation(
			internal.migrateLogs.migrateLogs,
			{
				dryRun: true,
				table: "personEvents",
			}
		);
		const doors = await backend.mutation(internal.migrateLogs.migrateLogs, {
			dryRun: true,
			table: "doorLog",
		});
		expect(events).toMatchObject({
			moved: 1,
			byKind: { "person.wifi_open": 1 },
			failures: [
				expect.objectContaining({
					table: "personEvents",
					reason: "transition has no event",
				}),
			],
			done: false,
			nextTable: "doorLog",
		});
		expect(doors).toMatchObject({
			moved: 1,
			byKind: { "door.lock": 1 },
			failures: [],
			done: true,
			nextTable: null,
		});
		expect(await counts(backend)).toEqual(before);
		expect(before).toEqual({ events: 2, doors: 1, activity: 0 });
	});

	it("dry run pages personEvents with a cursor, then doorLog", async () => {
		const backend = convexTest(schema, modules);
		await backend.run(async (context) => {
			const personId = await seedPerson(context, "ada@example.com");
			for (let index = 0; index <= MIGRATE_BATCH; index += 1)
				await context.db.insert("personEvents", {
					personId,
					at: index,
					kind: "wifi",
				});
		});
		const first = await backend.mutation(internal.migrateLogs.migrateLogs, {
			dryRun: true,
		});
		expect(first).toMatchObject({
			moved: MIGRATE_BATCH,
			done: false,
			nextTable: "personEvents",
		});
		expect(first.continueCursor).not.toBeNull();
		const second = await backend.mutation(
			internal.migrateLogs.migrateLogs,
			{
				dryRun: true,
				table: "personEvents",
				cursor: first.continueCursor,
			}
		);
		expect(second).toMatchObject({
			moved: 1,
			done: false,
			nextTable: "doorLog",
			continueCursor: null,
		});
		const third = await backend.mutation(internal.migrateLogs.migrateLogs, {
			dryRun: true,
			table: "doorLog",
		});
		expect(third).toMatchObject({ moved: 0, done: true, nextTable: null });
	});

	it("real run refuses the batch and writes nothing while any row fails", async () => {
		const backend = convexTest(schema, modules);
		await backend.run(async (context) => {
			const personId = await seedPerson(context, "ada@example.com");
			await context.db.insert("personEvents", {
				personId,
				at: 1,
				kind: "wifi",
			});
			await context.db.insert("personEvents", {
				personId,
				at: 2,
				kind: "email",
			});
		});
		const report = await backend.mutation(
			internal.migrateLogs.migrateLogs,
			{ dryRun: false }
		);
		expect(report).toMatchObject({
			moved: 0,
			done: false,
			failures: [
				expect.objectContaining({
					table: "personEvents",
					reason: "email has no template",
				}),
			],
		});
		expect(await counts(backend)).toEqual({
			events: 2,
			doors: 0,
			activity: 0,
		});
	});

	it("real run moves rows, and a second run moves nothing", async () => {
		const backend = convexTest(schema, modules);
		const personId = await backend.run((context) =>
			seedPerson(context, "ada@example.com")
		);
		await backend.run(async (context) => {
			await context.db.insert("personEvents", {
				personId,
				at: 1,
				actorId: personId,
				kind: "transition",
				event: "promote",
				from: "queued",
				to: "active",
			});
			await context.db.insert("doorLog", {
				at: 2,
				operation: "unlock",
				trigger: "app",
				email: "ada@example.com",
				name: "Ada Example",
				lockNames: ["Front door"],
				outcome: "ok",
				slot: "downstairs",
			});
		});
		const report = await backend.mutation(
			internal.migrateLogs.migrateLogs,
			{ dryRun: false }
		);
		expect(report).toMatchObject({
			moved: 2,
			byKind: { "person.transition": 1, "door.unlock": 1 },
			failures: [],
			done: true,
		});
		expect(await counts(backend)).toEqual({
			events: 0,
			doors: 0,
			activity: 2,
		});
		const rows = await backend.run((context) =>
			context.db.query("activityLog").collect()
		);
		const transition = rows.find((row) => row.kind === "person.transition");
		expect(transition).toMatchObject({
			at: 1,
			actor: "person",
			actorId: personId,
			personId,
			module: "people",
			details: {
				type: "transition",
				event: "promote",
				from: "queued",
				to: "active",
			},
		});
		const door = rows.find((row) => row.kind === "door.unlock");
		expect(door).toMatchObject({
			actor: "system",
			personId,
			slot: "downstairs",
			outcome: "ok",
			module: "door",
		});
		expect(door).not.toHaveProperty("email");
		expect(
			await backend.mutation(internal.migrateLogs.migrateLogs, {
				dryRun: false,
			})
		).toEqual({
			moved: 0,
			byKind: {},
			failures: [],
			done: true,
			nextTable: null,
			continueCursor: null,
		});
	});

	it("labels a migrated perk request with the perk's title while the perk exists", async () => {
		const backend = convexTest(schema, modules);
		await backend.run(async (context) => {
			const personId = await seedPerson(context, "ada@example.com");
			const perkId = await context.db.insert("perks", {
				partner: "Example Cloud",
				title: "Cloud credits",
				terms: "Terms",
				category: PERK_CATEGORIES[0],
				createdAt: 0,
			});
			const perkRequestId = await context.db.insert("perkRequests", {
				perkId,
				personId,
				requestedAt: 1,
				status: "requested",
				statusAt: 1,
			});
			await context.db.insert("personEvents", {
				personId,
				at: 5,
				kind: "perk",
				event: "requested",
				perkRequestId,
				meta: { perkId },
			});
		});
		await backend.mutation(internal.migrateLogs.migrateLogs, {
			dryRun: false,
		});
		const rows = await backend.run((context) =>
			context.db.query("activityLog").collect()
		);
		expect(rows).toEqual([
			expect.objectContaining({
				kind: "perkRequest.requested",
				label: "Cloud credits",
				entity: expect.stringMatching(/^perkRequests:/) as string,
				related: expect.stringMatching(/^perks:/) as string,
			}),
		]);
	});

	it("real run reschedules itself by name and args when a batch is full", async () => {
		const backend = convexTest(schema, modules);
		await backend.run(async (context) => {
			const personId = await seedPerson(context, "ada@example.com");
			for (let index = 0; index < MIGRATE_BATCH; index += 1)
				await context.db.insert("personEvents", {
					personId,
					at: index,
					kind: "wifi",
				});
		});
		const report = await backend.mutation(
			internal.migrateLogs.migrateLogs,
			{ dryRun: false }
		);
		expect(report).toMatchObject({ moved: MIGRATE_BATCH, done: false });
		const scheduled = await jobs(backend);
		expect(scheduled).toHaveLength(1);
		expect(scheduled[0]?.args).toEqual([{ dryRun: false }]);
	});

	it("real run does not reschedule when the batch is not full", async () => {
		const backend = convexTest(schema, modules);
		await backend.run(async (context) => {
			const personId = await seedPerson(context, "ada@example.com");
			await context.db.insert("personEvents", {
				personId,
				at: 1,
				kind: "wifi",
			});
		});
		await backend.mutation(internal.migrateLogs.migrateLogs, {
			dryRun: false,
		});
		expect(await jobs(backend)).toHaveLength(0);
	});

	it("real run reschedules itself when only the doorLog batch is full", async () => {
		const backend = convexTest(schema, modules);
		await backend.run(async (context) => {
			const personId = await seedPerson(context, "ada@example.com");
			for (let index = 0; index < MIGRATE_BATCH; index += 1)
				await context.db.insert("doorLog", {
					at: index,
					operation: "unlock",
					trigger: "app",
					email: "ada@example.com",
					name: "Ada Example",
					lockNames: ["Front door"],
					outcome: "ok",
					personId,
				});
		});
		const report = await backend.mutation(
			internal.migrateLogs.migrateLogs,
			{
				dryRun: false,
			}
		);
		expect(report).toMatchObject({ moved: MIGRATE_BATCH, done: false });
		const scheduled = await jobs(backend);
		expect(scheduled).toHaveLength(1);
		expect(scheduled[0]?.args).toEqual([{ dryRun: false }]);
	});

	it("moves an unresolved-email door row with its email, no personId and the system branch", async () => {
		const backend = convexTest(schema, modules);
		await backend.run((context) =>
			context.db.insert("doorLog", {
				at: 7,
				operation: "unlock",
				trigger: "app",
				email: "guest@example.com",
				name: "Guest Example",
				lockNames: ["Front door"],
				outcome: "ok",
				slot: "upstairs",
			})
		);
		const report = await backend.mutation(
			internal.migrateLogs.migrateLogs,
			{
				dryRun: false,
			}
		);
		expect(report).toMatchObject({
			moved: 1,
			byKind: { "door.unlock": 1 },
			failures: [],
		});
		const rows = await backend.run((context) =>
			context.db.query("activityLog").collect()
		);
		expect(rows).toEqual([
			expect.objectContaining({
				at: 7,
				kind: "door.unlock",
				module: "door",
				actor: "system",
				email: "guest@example.com",
				label: "Front door",
				slot: "upstairs",
				outcome: "ok",
				details: expect.objectContaining({
					type: "door",
					trigger: "app",
					lockNames: ["Front door"],
				}) as Record<string, unknown>,
			}),
		]);
		expect(rows[0]).not.toHaveProperty("personId");
		expect(rows[0]).not.toHaveProperty("name");
	});

	it("a migrated door row is found by the debounce index on activityLog", async () => {
		const backend = convexTest(schema, modules);
		const personId = await backend.run((context) =>
			seedPerson(context, "ada@example.com")
		);
		await backend.run((context) =>
			context.db.insert("doorLog", {
				at: 9,
				operation: "unlock",
				trigger: "app",
				email: "ada@example.com",
				name: "Ada Example",
				lockNames: ["Front door"],
				outcome: "ok",
				slot: "downstairs",
				durationMs: 4000,
				personId,
			})
		);
		await backend.mutation(internal.migrateLogs.migrateLogs, {
			dryRun: false,
		});
		const found = await backend.run((context) =>
			context.db
				.query("activityLog")
				.withIndex("by_personId_and_slot_and_outcome_and_at", (range) =>
					range
						.eq("personId", personId)
						.eq("slot", "downstairs")
						.eq("outcome", "ok")
				)
				.order("desc")
				.first()
		);
		expect(found).toMatchObject({
			kind: "door.unlock",
			at: 9,
			details: expect.objectContaining({ durationMs: 4000 }) as Record<
				string,
				unknown
			>,
		});
	});

	it("dry run fails a perk row whose perkId is not a perks id, and writes nothing", async () => {
		const backend = convexTest(schema, modules);
		await backend.run(async (context) => {
			const personId = await seedPerson(context, "ada@example.com");
			const perkId = await context.db.insert("perks", {
				partner: "Example Cloud",
				title: "Cloud credits",
				terms: "Terms",
				category: PERK_CATEGORIES[0],
				createdAt: 0,
			});
			const perkRequestId = await context.db.insert("perkRequests", {
				perkId,
				personId,
				requestedAt: 1,
				status: "requested",
				statusAt: 1,
			});
			await context.db.insert("personEvents", {
				personId,
				at: 5,
				kind: "perk",
				event: "requested",
				perkRequestId,
				meta: { perkId: "not a perk id" },
			});
		});
		const report = await backend.mutation(
			internal.migrateLogs.migrateLogs,
			{
				dryRun: true,
				table: "personEvents",
			}
		);
		expect(report).toMatchObject({
			moved: 0,
			failures: [
				expect.objectContaining({
					table: "personEvents",
					reason: "perk perkId is not a perks id",
				}),
			],
		});
		expect(await counts(backend)).toEqual({
			events: 1,
			doors: 0,
			activity: 0,
		});
	});
});
