import { convexTest, type TestConvex } from "convex-test";
import { errAsync } from "neverthrow";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { activityRows } from "../test-stubs/activityRows.ts";
import { runAndCollectLogs } from "../test-stubs/runAndCollectLogs.ts";

import { internal } from "./_generated/api";
import { titleOf } from "./lib/activity/titles.ts";
import { NINETY_DAYS } from "./lib/constants.ts";
import type { JobName, JobReason } from "./lib/jobNames.ts";
import { logJobRun } from "./lib/jobRun.ts";
import { setWeatherProviderForTests } from "./lib/weather/provider.ts";
import { PURGE_BATCH } from "./notify/inbox.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("/convex/**/*.*s");

async function titles(backend: TestConvex<typeof schema>) {
	const rows = await activityRows(backend);
	return rows
		.filter((row) => row.kind === "system.job_run")
		.map((row) => titleOf({ kind: row.kind, details: row.details }));
}

describe("jobs.run", () => {
	it("logs a run that found nothing", async () => {
		const backend = convexTest(schema, modules);
		await backend.action(internal.jobs.run, { job: "applicants" });
		expect(await titles(backend)).toEqual([
			"Old applicant cleanup: nothing to do",
		]);
	});

	it("logs a run with nothing to count as done", async () => {
		const backend = convexTest(schema, modules);
		await backend.action(internal.jobs.run, { job: "viewSalts" });
		expect(await titles(backend)).toEqual(["View count preparation: done"]);
	});

	it("writes one entry with the total for a run of several batches", async () => {
		const backend = convexTest(schema, modules);
		const total = PURGE_BATCH + 1;
		await backend.run(async (context) => {
			const personId = await context.db.insert("people", {
				email: "ada@example.com",
				firstName: "Ada",
				lastName: "Example",
				tier: "member",
				stage: "active",
				stageSince: 0,
			});
			for (let index = 0; index < total; index++)
				await context.db.insert("notifications", {
					personId,
					kind: "perkAdded",
					title: "Old",
					body: "Old",
					url: "/",
					createdAt: Date.now() - NINETY_DAYS - 1000,
				});
		});
		await runAndCollectLogs(backend, () =>
			backend.action(internal.jobs.run, { job: "notificationHistory" })
		);
		expect(await titles(backend)).toEqual([
			`Old notification cleanup: ${String(total)}`,
		]);
	});
});

/** The entries a series of runs writes: a reason for a failed run, null for one that worked. */
async function entriesOf(job: JobName, runs: (JobReason | null)[]) {
	const backend = convexTest(schema, modules);
	await backend.run(async (context) => {
		for (const failed of runs)
			await logJobRun(context, {
				job,
				...(failed !== null && { failed }),
			});
	});
	return titles(backend);
}

describe("logJobRun", () => {
	it.each([
		["healthy runs", [null, null], []],
		["a first failure", ["error"], ["Weather check failed"]],
		[
			"a failure that lasts",
			[null, "error", "unreachable"],
			["Weather check failed"],
		],
		[
			"a failure, then a recovery",
			["error", null, null],
			["Weather check failed", "Weather check works again"],
		],
		[
			"a second failure after a recovery",
			["error", null, "error"],
			[
				"Weather check failed",
				"Weather check works again",
				"Weather check failed",
			],
		],
	] as [string, (JobReason | null)[], string[]][])(
		"a frequent job logs only the changes: %s",
		async (_name, runs, expected) => {
			expect(await entriesOf("weather", runs)).toEqual(expected);
		}
	);

	it("a daily job logs every run", async () => {
		expect(await entriesOf("digest", ["error", "error", null])).toEqual([
			"Daily email digest failed",
			"Daily email digest failed",
			"Daily email digest: done",
		]);
	});
});

describe("a failing job", () => {
	beforeEach(() => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
	});
	afterEach(() => {
		setWeatherProviderForTests(undefined);
		vi.restoreAllMocks();
	});

	it("logs a failure the job handled itself", async () => {
		const backend = convexTest(schema, modules);
		setWeatherProviderForTests({
			read: () =>
				errAsync({ type: "WeatherProviderFailed", detail: "down" }),
		});
		await backend.action(internal.jobs.run, { job: "weather" });
		const rows = await activityRows(backend);
		expect(rows.map((row) => row.details)).toEqual([
			{
				type: "job",
				job: "weather",
				outcome: "failed",
				reason: "unreachable",
			},
		]);
	});

	it("logs nothing for a job that is not set up here, not even a recovery", async () => {
		const backend = convexTest(schema, modules);
		await backend.run((context) =>
			logJobRun(context, { job: "occupancy", failed: "error" })
		);
		await backend.action(internal.jobs.run, { job: "occupancy" });
		expect(await titles(backend)).toEqual([
			"Occupancy counter check failed",
		]);
	});

	it("logs one failure when a later batch fails", async () => {
		const backend = convexTest(schema, modules);
		await expect(
			backend.action(internal.jobs.run, {
				job: "guestWindows",
				batch: { cursor: "not a cursor" },
				soFar: 5,
			})
		).rejects.toThrow();
		expect(await titles(backend)).toEqual(["Guest access expiry failed"]);
	});

	it("logs a thrown error without its text, and throws it on", async () => {
		const backend = convexTest(schema, modules);
		setWeatherProviderForTests({
			read: () => {
				throw new Error("secret ada@example.com");
			},
		});
		await expect(
			backend.action(internal.jobs.run, { job: "weather" })
		).rejects.toThrow("secret");
		const rows = await activityRows(backend);
		expect(rows.map((row) => row.details)).toEqual([
			{ type: "job", job: "weather", outcome: "failed", reason: "error" },
		]);
		expect(JSON.stringify(rows)).not.toContain("ada@example.com");
	});
});
