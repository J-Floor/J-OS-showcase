import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import {
	scheduledRunsOf,
	seedRows,
	type ActivityInsert,
} from "../test-stubs/backfillHarness.ts";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { BACKFILL_BATCH } from "./lib/activity/backfillField.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

/** One agreement row per index, filed under the person. */
function rowAt(index: number, personId: Id<"people">): ActivityInsert {
	return {
		at: index,
		kind: "agreement.signed",
		module: "people",
		page: "community",
		actor: "person",
		actorId: personId,
		personId,
		details: { type: "none" },
	};
}

/** Seeds `count` rows whose search text has plain words and no suffixes. */
function seed(context: MutationCtx, count: number): Promise<void> {
	return seedRows(context, count, (index, personId) => ({
		...rowAt(index, personId),
		searchText: "email sent",
	}));
}

/** Every scheduled run of this backfill. */
function jobs(backend: ReturnType<typeof convexTest>) {
	return scheduledRunsOf(
		backend,
		"backfillSearchSuffixes:backfillSearchSuffixes"
	);
}

describe("backfillSearchSuffixes", () => {
	it("dry run counts the rows lacking suffixes and writes nothing", async () => {
		const backend = convexTest(schema, modules);
		await backend.run((context) => seed(context, 3));

		const report = await backend.mutation(
			internal.backfillSearchSuffixes.backfillSearchSuffixes,
			{ dryRun: true, cursor: null }
		);

		expect(report).toMatchObject({ updated: 3, isDone: true });
		const rows = await backend.run((context) =>
			context.db.query("activityLog").collect()
		);
		expect(rows.every((row) => row.searchText === "email sent")).toBe(true);
	});

	it("real run adds the suffixes, then a dry run finds nothing left", async () => {
		const backend = convexTest(schema, modules);
		await backend.run((context) => seed(context, 3));

		const real = await backend.mutation(
			internal.backfillSearchSuffixes.backfillSearchSuffixes,
			{ dryRun: false, cursor: null }
		);
		expect(real).toMatchObject({ updated: 3, isDone: true });

		const rows = await backend.run((context) =>
			context.db.query("activityLog").collect()
		);
		for (const row of rows)
			expect(row.searchText).toBe("email sent mail ail il ent nt");

		const dry = await backend.mutation(
			internal.backfillSearchSuffixes.backfillSearchSuffixes,
			{ dryRun: true, cursor: null }
		);
		expect(dry).toMatchObject({ updated: 0, isDone: true });
	});

	it("leaves a row without search text alone", async () => {
		const backend = convexTest(schema, modules);
		const id = await backend.run((context) =>
			context.db.insert("activityLog", {
				at: 1,
				kind: "agreement.signed",
				module: "people",
				page: "community",
				actor: "system",
				details: { type: "none" },
			})
		);

		const report = await backend.mutation(
			internal.backfillSearchSuffixes.backfillSearchSuffixes,
			{ dryRun: false, cursor: null }
		);

		expect(report).toMatchObject({ updated: 0, isDone: true });
		const row = await backend.run((context) => context.db.get(id));
		expect(row?.searchText).toBeUndefined();
	});

	it("a real run that fills a batch schedules the next one from its cursor", async () => {
		const backend = convexTest(schema, modules);
		await backend.run((context) => seed(context, BACKFILL_BATCH + 1));

		const first = await backend.mutation(
			internal.backfillSearchSuffixes.backfillSearchSuffixes,
			{ dryRun: false, cursor: null }
		);

		expect(first).toMatchObject({ updated: BACKFILL_BATCH, isDone: false });
		const scheduled = await jobs(backend);
		expect(scheduled).toHaveLength(1);
		expect(scheduled[0]?.args).toEqual([
			{ dryRun: false, cursor: first.continueCursor },
		]);
	});

	it("a dry run schedules nothing", async () => {
		const backend = convexTest(schema, modules);
		await backend.run((context) => seed(context, BACKFILL_BATCH + 1));

		await backend.mutation(
			internal.backfillSearchSuffixes.backfillSearchSuffixes,
			{ dryRun: true, cursor: null }
		);

		expect(await jobs(backend)).toHaveLength(0);
	});
});
