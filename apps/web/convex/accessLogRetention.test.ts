import { convexTest, type TestConvex } from "convex-test";
import { describe, expect, it } from "vitest";

import { activityRowShape } from "../test-stubs/activityRowShape.ts";
import { runAndCollectLogs } from "../test-stubs/runAndCollectLogs.ts";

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
			backend.action(internal.jobs.run, { job: "doorLog" })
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
			backend.action(internal.jobs.run, { job: "wifiOpens" })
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
const JOB_DETAILS = {
	type: "job" as const,
	job: "weather",
	outcome: "failed" as const,
};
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
			backend.action(internal.jobs.run, { job: "doorLog" })
		);

		const all = await shapes(backend);
		expect(all.filter((shape) => shape.kind !== "system.job_run")).toEqual([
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
		expect(
			all.find((shape) => shape.kind === "system.job_run")?.details
		).toEqual({
			type: "job",
			job: "doorLog",
			outcome: "done",
			count: RETENTION_BATCH + 1,
		});
	});

	it("asks for one next batch when the batch is full", async () => {
		const backend = convexTest(schema, modules);
		const old = Date.now() - TWELVE_MONTHS - DAY;
		await backend.run(async (context) => {
			for (let index = 0; index < RETENTION_BATCH; index++)
				await context.db.insert(
					"activityLog",
					activityRow("door.lock", old, DOOR_DETAILS)
				);
		});
		expect(
			await backend.mutation(internal.accessLogRetention.purgeDoorLog, {})
		).toEqual({ count: RETENTION_BATCH, next: {} });
	});

	it("shares its batch with the old doorLog rows: one full run asks for one more", async () => {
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
		expect(
			await backend.mutation(internal.accessLogRetention.purgeDoorLog, {})
		).toEqual({ count: RETENTION_BATCH, next: {} });
		const all = await shapes(backend);
		expect(all.map((shape) => [shape.kind, shape.at])).toEqual([
			["door.lock", old],
		]);
	});
});

describe("purgeWifiEvents on the activity log", () => {
	it("deletes only old person.wifi_open rows and counts them", async () => {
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
		expect(
			await backend.mutation(
				internal.accessLogRetention.purgeWifiEvents,
				{}
			)
		).toEqual({ count: 1 });
		const all = await shapes(backend);
		expect(all.map((shape) => shape.kind)).toEqual([
			"door.unlock",
			"person.step",
			"person.wifi_open",
		]);
		expect(all.find((shape) => shape.kind === "person.wifi_open")?.at).toBe(
			now
		);
	});
});

describe("purgeSystemEvents", () => {
	it("deletes system rows older than 90 days, keeps newer ones and other classes", async () => {
		const backend = convexTest(schema, modules);
		const now = Date.now();
		await backend.run(async (context) => {
			await context.db.insert(
				"activityLog",
				activityRow("system.job_run", now - 91 * DAY, JOB_DETAILS)
			);
			await context.db.insert(
				"activityLog",
				activityRow("system.job_run", now - 89 * DAY, JOB_DETAILS)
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
		expect(result).toEqual({ count: 1 });
		const all = await shapes(backend);
		expect(all.map((shape) => shape.kind)).toEqual([
			"person.step",
			"system.job_run",
		]);
	});

	it("asks for its next batch when the batch is full", async () => {
		const backend = convexTest(schema, modules);
		await backend.run(async (context) => {
			for (let index = 0; index < RETENTION_BATCH; index++)
				await context.db.insert(
					"activityLog",
					activityRow(
						"system.job_run",
						Date.now() - 200 * DAY,
						JOB_DETAILS
					)
				);
		});
		expect(
			await backend.mutation(
				internal.accessLogRetention.purgeSystemEvents,
				{}
			)
		).toEqual({ count: RETENTION_BATCH, next: {} });
	});
});
