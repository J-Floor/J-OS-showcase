import { convexTest, type TestConvex } from "convex-test";
import { describe, expect, it } from "vitest";

import { activityRowShape } from "../test-stubs/activityRowShape.ts";
import { runAndCollectLogs } from "../test-stubs/runAndCollectLogs.ts";
import { scheduledJobs } from "../test-stubs/scheduledJobs.ts";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { RETENTION_BATCH, TWELVE_MONTHS } from "./accessLogRetention.ts";
import { PAGE_OF, type ActivityKind, MODULE_OF } from "./lib/activity/kinds.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("/convex/**/*.*s");
const DAY = 86_400_000;

describe("purgeDoorLog", () => {
	it("deletes rows older than 12 months across several batches and keeps newer ones", async () => {
		const backend = convexTest(schema, modules);
		const now = Date.now();
		await backend.run(async (context) => {
			for (let index = 0; index < RETENTION_BATCH + 1; index++)
				await context.db.insert("doorLog", {
					at: now - TWELVE_MONTHS - DAY,
					operation: "unlock",
					trigger: "app",
					email: "ada@jfloor.test",
					name: "Ada",
					lockNames: [],
					outcome: "ok",
				});
			await context.db.insert("doorLog", {
				at: now - TWELVE_MONTHS + DAY,
				operation: "unlock",
				trigger: "app",
				email: "kept@jfloor.test",
				name: "Kept",
				lockNames: [],
				outcome: "ok",
			});
		});

		await runAndCollectLogs(backend, () =>
			backend.mutation(internal.accessLogRetention.purgeDoorLog, {})
		);

		const left = await backend.run((context) =>
			context.db.query("doorLog").collect()
		);
		expect(left.map((row) => row.email)).toEqual(["kept@jfloor.test"]);
	});
});

describe("purgeWifiEvents", () => {
	it("deletes only old wifi events, across batches", async () => {
		const backend = convexTest(schema, modules);
		const now = Date.now();
		await backend.run(async (context) => {
			const personId = await context.db.insert("people", {
				email: "ada@jfloor.test",
				firstName: "Ada",
				lastName: "L",
				tier: "member",
				stage: "active",
				stageSince: now,
			});
			for (let index = 0; index < RETENTION_BATCH + 1; index++)
				await context.db.insert("personEvents", {
					personId,
					at: now - TWELVE_MONTHS - DAY,
					kind: "wifi",
				});
			await context.db.insert("personEvents", {
				personId,
				at: now - TWELVE_MONTHS + DAY,
				kind: "wifi",
			});
			await context.db.insert("personEvents", {
				personId,
				at: now - TWELVE_MONTHS - DAY,
				kind: "door",
			});
		});

		await runAndCollectLogs(backend, () =>
			backend.mutation(internal.accessLogRetention.purgeWifiEvents, {})
		);

		const left = await backend.run((context) =>
			context.db.query("personEvents").collect()
		);
		expect(
			left
				.map((row) => row.kind)
				.sort((first, second) => first.localeCompare(second))
		).toEqual(["door", "wifi"]);
		expect(left.find((row) => row.kind === "wifi")!.at).toBeGreaterThan(
			now - TWELVE_MONTHS
		);
	});
});

type ActivityRow = Omit<Doc<"activityLog">, "_id" | "_creationTime">;

/** One activity row, shaped as a system job writes it. */
function activityRow(
	kind: ActivityKind,
	at: number,
	details: ActivityRow["details"]
): ActivityRow {
	return {
		kind,
		at,
		module: MODULE_OF[kind],
		page: PAGE_OF[MODULE_OF[kind]],
		actor: "system",
		details,
	};
}

const DOOR_DETAILS = {
	type: "door" as const,
	trigger: "app" as const,
	lockNames: [],
};
const COUNT_DETAILS = { type: "count" as const, count: 1 };
const NONE_DETAILS = { type: "none" as const };
const STEP_DETAILS = { type: "step" as const, stepId: "welcome" };

/** Every activity row, as writer-facing shapes, sorted by kind then details. */
async function shapes(backend: TestConvex<typeof schema>) {
	const rows = await backend.run((context) =>
		context.db.query("activityLog").collect()
	);
	return rows
		.map((row) => ({ ...activityRowShape(row), at: row.at }))
		.toSorted((first, second) =>
			JSON.stringify(first).localeCompare(JSON.stringify(second))
		);
}

/** Only the count rows the retention purges wrote. */
async function retentionRows(backend: TestConvex<typeof schema>) {
	const all = await shapes(backend);
	return all.filter((shape) => shape.kind === "system.retention");
}

describe("purgeDoorLog on the activity log", () => {
	it("deletes old door rows across batches, keeps newer door rows and other kinds, and logs the count", async () => {
		const backend = convexTest(schema, modules);
		const now = Date.now();
		const old = now - TWELVE_MONTHS - DAY;
		const kept = now - TWELVE_MONTHS + DAY;
		await backend.run(async (context) => {
			for (let index = 0; index < RETENTION_BATCH + 1; index++)
				await context.db.insert(
					"activityLog",
					activityRow("door.unlock", old, DOOR_DETAILS)
				);
			await context.db.insert(
				"activityLog",
				activityRow("door.unlock", kept, DOOR_DETAILS)
			);
			await context.db.insert(
				"activityLog",
				activityRow("person.wifi_open", old, NONE_DETAILS)
			);
			await context.db.insert(
				"activityLog",
				activityRow("person.step", old, STEP_DETAILS)
			);
		});

		await runAndCollectLogs(backend, () =>
			backend.mutation(internal.accessLogRetention.purgeDoorLog, {})
		);

		const all = await shapes(backend);
		expect(
			all.filter((shape) => shape.kind !== "system.retention")
		).toEqual([
			{
				kind: "door.unlock",
				actor: "system",
				actorId: undefined,
				personId: undefined,
				entity: undefined,
				related: undefined,
				label: undefined,
				details: DOOR_DETAILS,
				at: kept,
			},
			{
				kind: "person.step",
				actor: "system",
				actorId: undefined,
				personId: undefined,
				entity: undefined,
				related: undefined,
				label: undefined,
				details: STEP_DETAILS,
				at: old,
			},
			{
				kind: "person.wifi_open",
				actor: "system",
				actorId: undefined,
				personId: undefined,
				entity: undefined,
				related: undefined,
				label: undefined,
				details: NONE_DETAILS,
				at: old,
			},
		]);
		const retention = await retentionRows(backend);
		const counts = retention.map((shape) => shape.details);
		expect(
			counts.toSorted((first, second) =>
				JSON.stringify(first).localeCompare(JSON.stringify(second))
			)
		).toEqual([
			{ type: "count", count: 1 },
			{ type: "count", count: RETENTION_BATCH },
		]);
		expect(retention.map((shape) => shape.label)).toEqual([
			"Door log",
			"Door log",
		]);
	});

	it("logs nothing when no door row is old enough", async () => {
		const backend = convexTest(schema, modules);
		await backend.run((context) =>
			context.db.insert(
				"activityLog",
				activityRow("door.unlock", Date.now(), DOOR_DETAILS)
			)
		);
		await backend.mutation(internal.accessLogRetention.purgeDoorLog, {});
		expect(await retentionRows(backend)).toEqual([]);
	});

	it("schedules one next run, by name and args, when the batch is full", async () => {
		const backend = convexTest(schema, modules);
		const old = Date.now() - TWELVE_MONTHS - DAY;
		await backend.run(async (context) => {
			for (let index = 0; index < RETENTION_BATCH; index++)
				await context.db.insert(
					"activityLog",
					activityRow("door.lock", old, DOOR_DETAILS)
				);
		});
		await backend.mutation(internal.accessLogRetention.purgeDoorLog, {});
		const jobs = await scheduledJobs(backend);
		expect(jobs.map((job) => ({ name: job.name, args: job.args }))).toEqual(
			[{ name: "accessLogRetention:purgeDoorLog", args: [{}] }]
		);
	});

	it("shares its batch with the old doorLog rows: one full run reschedules once", async () => {
		const backend = convexTest(schema, modules);
		const old = Date.now() - TWELVE_MONTHS - DAY;
		await backend.run(async (context) => {
			for (let index = 0; index < RETENTION_BATCH; index++)
				await context.db.insert("doorLog", {
					at: old,
					operation: "unlock",
					trigger: "app",
					email: "ada@example.com",
					name: "Ada",
					lockNames: [],
					outcome: "ok",
				});
			await context.db.insert(
				"activityLog",
				activityRow("door.lock", old, DOOR_DETAILS)
			);
		});
		await backend.mutation(internal.accessLogRetention.purgeDoorLog, {});
		const jobs = await scheduledJobs(backend);
		expect(jobs.map((job) => job.name)).toEqual([
			"accessLogRetention:purgeDoorLog",
		]);
		const all = await shapes(backend);
		expect(all.map((shape) => [shape.kind, shape.at])).toEqual([
			["door.lock", old],
		]);
	});
});

describe("purgeWifiEvents on the activity log", () => {
	it("deletes only old person.wifi_open rows and logs the count", async () => {
		const backend = convexTest(schema, modules);
		const now = Date.now();
		const old = now - TWELVE_MONTHS - DAY;
		await backend.run(async (context) => {
			await context.db.insert(
				"activityLog",
				activityRow("person.wifi_open", old, NONE_DETAILS)
			);
			await context.db.insert(
				"activityLog",
				activityRow("person.wifi_open", now, NONE_DETAILS)
			);
			await context.db.insert(
				"activityLog",
				activityRow("door.unlock", old, DOOR_DETAILS)
			);
			await context.db.insert(
				"activityLog",
				activityRow("person.step", old, STEP_DETAILS)
			);
		});
		await backend.mutation(internal.accessLogRetention.purgeWifiEvents, {});
		const all = await shapes(backend);
		expect(
			all
				.filter((shape) => shape.kind !== "system.retention")
				.map((shape) => shape.kind)
		).toEqual(["door.unlock", "person.step", "person.wifi_open"]);
		expect(all.find((shape) => shape.kind === "person.wifi_open")?.at).toBe(
			now
		);
		expect(await retentionRows(backend)).toEqual([
			{
				kind: "system.retention",
				actor: "system",
				actorId: undefined,
				personId: undefined,
				entity: undefined,
				related: undefined,
				label: "Wi-Fi opens",
				details: { type: "count", count: 1 },
				at: expect.any(Number) as number,
			},
		]);
	});

	it("logs nothing when it deletes nothing", async () => {
		const backend = convexTest(schema, modules);
		await backend.mutation(internal.accessLogRetention.purgeWifiEvents, {});
		expect(await retentionRows(backend)).toEqual([]);
	});
});

describe("purgeSystemEvents", () => {
	it("deletes system rows older than 90 days, keeps newer ones and other classes", async () => {
		const backend = convexTest(schema, modules);
		const now = Date.now();
		await backend.run(async (context) => {
			await context.db.insert(
				"activityLog",
				activityRow(
					"system.suggestions_received",
					now - 91 * DAY,
					COUNT_DETAILS
				)
			);
			await context.db.insert(
				"activityLog",
				activityRow(
					"system.suggestions_received",
					now - 89 * DAY,
					COUNT_DETAILS
				)
			);
			await context.db.insert(
				"activityLog",
				activityRow("person.step", now - 400 * DAY, STEP_DETAILS)
			);
		});
		const result = await backend.mutation(
			internal.accessLogRetention.purgeSystemEvents,
			{}
		);
		expect(result).toEqual({ deleted: 1 });
		const all = await shapes(backend);
		expect(all.map((shape) => shape.kind)).toEqual([
			"person.step",
			"system.retention",
			"system.suggestions_received",
		]);
		expect(
			all.find((shape) => shape.kind === "system.retention")
		).toMatchObject({
			label: "System log",
			details: { type: "count", count: 1 },
		});
	});

	it("deletes its own old count rows without logging them", async () => {
		const backend = convexTest(schema, modules);
		const old = Date.now() - 200 * DAY;
		await backend.run((context) =>
			context.db.insert(
				"activityLog",
				activityRow("system.retention", old, COUNT_DETAILS)
			)
		);
		const result = await backend.mutation(
			internal.accessLogRetention.purgeSystemEvents,
			{}
		);
		expect(result).toEqual({ deleted: 1 });
		expect(await shapes(backend)).toEqual([]);
	});

	it("schedules its next run when the batch is full", async () => {
		const backend = convexTest(schema, modules);
		await backend.run(async (context) => {
			for (let index = 0; index < RETENTION_BATCH; index++)
				await context.db.insert(
					"activityLog",
					activityRow(
						"system.suggestions_purged",
						Date.now() - 200 * DAY,
						COUNT_DETAILS
					)
				);
		});
		await backend.mutation(
			internal.accessLogRetention.purgeSystemEvents,
			{}
		);
		const jobs = await scheduledJobs(backend);
		expect(jobs.map((job) => ({ name: job.name, args: job.args }))).toEqual(
			[{ name: "accessLogRetention:purgeSystemEvents", args: [{}] }]
		);
	});
});
