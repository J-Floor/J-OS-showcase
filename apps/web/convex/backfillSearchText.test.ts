import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { internal } from "./_generated/api";
import type { MutationCtx } from "./_generated/server";
import { BACKFILL_BATCH } from "./backfillSearchText.ts";
import { searchTextOf } from "./lib/activity/searchText.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

/** Seeds a person and `count` rows that have no search text yet. */
async function seedRows(context: MutationCtx, count: number): Promise<void> {
	const personId = await context.db.insert("people", {
		email: "ada@example.com",
		firstName: "Ada",
		lastName: "Example",
		tier: "member",
		stage: "active",
		stageSince: 0,
	});
	for (let index = 0; index < count; index++)
		await context.db.insert("activityLog", {
			at: index,
			kind: "agreement.signed",
			module: "people",
			actor: "person",
			actorId: personId,
			personId,
			details: { type: "none" },
		});
}

/** Every scheduled run of this backfill, straight off the system table. */
async function jobs(backend: ReturnType<typeof convexTest>) {
	const all = await backend.run((context) =>
		context.db.system.query("_scheduled_functions").collect()
	);
	return all.filter(
		(job) => job.name === "backfillSearchText:backfillSearchText"
	);
}

describe("backfillSearchText", () => {
	it("dry run counts the rows without search text and writes nothing", async () => {
		const backend = convexTest(schema, modules);
		await backend.run((context) => seedRows(context, 3));

		const report = await backend.mutation(
			internal.backfillSearchText.backfillSearchText,
			{ dryRun: true, cursor: null }
		);

		expect(report).toMatchObject({ updated: 3, isDone: true });
		const rows = await backend.run((context) =>
			context.db.query("activityLog").collect()
		);
		expect(rows.every((row) => row.searchText === undefined)).toBe(true);
	});

	it("real run writes the search text, then a dry run finds nothing left", async () => {
		const backend = convexTest(schema, modules);
		await backend.run((context) => seedRows(context, 3));

		const real = await backend.mutation(
			internal.backfillSearchText.backfillSearchText,
			{ dryRun: false, cursor: null }
		);
		expect(real).toMatchObject({ updated: 3, isDone: true });

		const rows = await backend.run((context) =>
			context.db.query("activityLog").collect()
		);
		for (const row of rows)
			expect(row.searchText).toBe(
				searchTextOf(
					{ kind: "agreement.signed" },
					{
						person: { firstName: "Ada", lastName: "Example" },
						actor: { firstName: "Ada", lastName: "Example" },
					}
				)
			);

		const dry = await backend.mutation(
			internal.backfillSearchText.backfillSearchText,
			{ dryRun: true, cursor: null }
		);
		expect(dry).toMatchObject({ updated: 0, isDone: true });
	});

	it("leaves a row that already has search text alone", async () => {
		const backend = convexTest(schema, modules);
		const id = await backend.run(async (context) => {
			return context.db.insert("activityLog", {
				at: 1,
				kind: "agreement.signed",
				module: "people",
				actor: "system",
				details: { type: "none" },
				searchText: "kept as written",
			});
		});

		const report = await backend.mutation(
			internal.backfillSearchText.backfillSearchText,
			{ dryRun: false, cursor: null }
		);

		expect(report).toMatchObject({ updated: 0, isDone: true });
		const row = await backend.run((context) => context.db.get(id));
		expect(row?.searchText).toBe("kept as written");
	});

	it("a dry run schedules nothing", async () => {
		const backend = convexTest(schema, modules);
		await backend.run((context) => seedRows(context, BACKFILL_BATCH + 1));

		await backend.mutation(internal.backfillSearchText.backfillSearchText, {
			dryRun: true,
			cursor: null,
		});

		expect(await jobs(backend)).toHaveLength(0);
	});

	it("a real run that fills a batch schedules the next one from its cursor", async () => {
		const backend = convexTest(schema, modules);
		await backend.run((context) => seedRows(context, BACKFILL_BATCH + 1));

		const first = await backend.mutation(
			internal.backfillSearchText.backfillSearchText,
			{ dryRun: false, cursor: null }
		);

		expect(first).toMatchObject({ updated: BACKFILL_BATCH, isDone: false });
		const scheduled = await jobs(backend);
		expect(scheduled).toHaveLength(1);
		expect(scheduled[0]?.args).toEqual([
			{ dryRun: false, cursor: first.continueCursor },
		]);
	});

	it("a real run that reaches the end schedules nothing", async () => {
		const backend = convexTest(schema, modules);
		await backend.run((context) => seedRows(context, 3));

		const report = await backend.mutation(
			internal.backfillSearchText.backfillSearchText,
			{ dryRun: false, cursor: null }
		);

		expect(report).toMatchObject({ updated: 3, isDone: true });
		expect(await jobs(backend)).toHaveLength(0);
	});

	it("pages a full batch, then picks up the rest from the cursor", async () => {
		const backend = convexTest(schema, modules);
		await backend.run((context) => seedRows(context, BACKFILL_BATCH + 1));

		const first = await backend.mutation(
			internal.backfillSearchText.backfillSearchText,
			{ dryRun: false, cursor: null }
		);
		expect(first).toMatchObject({ updated: BACKFILL_BATCH, isDone: false });

		const second = await backend.mutation(
			internal.backfillSearchText.backfillSearchText,
			{ dryRun: false, cursor: first.continueCursor }
		);
		expect(second).toMatchObject({ updated: 1, isDone: true });
	});
});
