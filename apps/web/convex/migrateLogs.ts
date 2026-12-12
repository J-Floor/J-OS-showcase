// PROD-GATED one-off: moves every `personEvents` and `doorLog` row into
// `activityLog` (`lib/activity/fromLegacy.ts` maps each row). A human runs it
// via the CLI: dry, then for real, then dry again to confirm nothing is left.
//
// A dry run deletes nothing, so it pages both tables with a cursor (`table`
// and `cursor` come back as `nextTable` and `continueCursor`). A real run
// takes one batch of each table (MIGRATE_BATCH rows), not the whole table:
// the batch is one transaction, so a failure refuses that batch only. The
// batch logs each row and deletes the old one, and a full batch schedules the
// next run. The real run is therefore never all-or-nothing per table.
//
// A failing row is not coerced. Run the dry run until it reports no failures
// BEFORE the real run, fixing or deleting each failing row by id (the dry run
// lists each failure with its `table` and `id`). Only then start the real run.
//
//   bunx convex run migrateLogs:migrateLogs '{"dryRun":true}' --prod   # repeat with the returned nextTable and continueCursor until done; fix or delete each failing row by id
//   bunx convex run migrateLogs:migrateLogs '{"dryRun":true}' --prod   # re-run until failures is empty, BEFORE the real run
//   bunx convex run migrateLogs:migrateLogs '{"dryRun":false}' --prod
//   bunx convex run migrateLogs:migrateLogs '{"dryRun":true}' --prod   # expect moved 0
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import {
	fromDoorLog,
	fromPersonEvent,
	type Mapped,
	type PerkContext,
	perkIdOf,
} from "./lib/activity/fromLegacy.ts";
import { logActivity } from "./lib/activity/log.ts";
import { peopleByEmail } from "./lib/emailAddress.ts";
import { internalMutation } from "./lib/functions.ts";
import { clearable } from "./lib/validate.ts";

export const MIGRATE_BATCH = 200;

type LegacyTable = "personEvents" | "doorLog";

type Failure = { table: string; id: string; reason: string };

export type MigrateReport = {
	moved: number;
	byKind: Record<string, number>;
	failures: Failure[];
	done: boolean;
	nextTable: LegacyTable | null;
	continueCursor: string | null;
};

type Pending = {
	table: LegacyTable;
	id: string;
	mapped: Mapped;
	remove: () => Promise<void>;
};

export const migrateLogs = internalMutation({
	args: {
		dryRun: v.boolean(),
		table: v.optional(
			v.union(v.literal("personEvents"), v.literal("doorLog"))
		),
		cursor: clearable(v.string()),
	},
	handler: async (context, args): Promise<MigrateReport> => {
		if (args.dryRun)
			return dryRunPage(
				context,
				args.table ?? "personEvents",
				args.cursor ?? null
			);
		return moveBatch(context);
	},
});

async function dryRunPage(
	context: MutationCtx,
	table: LegacyTable,
	cursor: string | null
): Promise<MigrateReport> {
	if (table === "personEvents") {
		const page = await context.db
			.query("personEvents")
			.paginate({ cursor, numItems: MIGRATE_BATCH });
		const pending = await mapPersonEvents(context, page.page);
		return {
			...tally(pending),
			done: false,
			nextTable: page.isDone ? "doorLog" : "personEvents",
			continueCursor: page.isDone ? null : page.continueCursor,
		};
	}
	const page = await context.db
		.query("doorLog")
		.paginate({ cursor, numItems: MIGRATE_BATCH });
	const pending = await mapDoorLogs(context, page.page);
	return {
		...tally(pending),
		done: page.isDone,
		nextTable: null,
		continueCursor: page.isDone ? null : page.continueCursor,
	};
}

async function moveBatch(context: MutationCtx): Promise<MigrateReport> {
	const events = await context.db.query("personEvents").take(MIGRATE_BATCH);
	const doors = await context.db.query("doorLog").take(MIGRATE_BATCH);
	const pending = [
		...(await mapPersonEvents(context, events)),
		...(await mapDoorLogs(context, doors)),
	];
	const report = tally(pending);
	if (report.failures.length > 0)
		return { ...report, moved: 0, byKind: {}, done: false };
	for (const item of pending) {
		if (!item.mapped.ok) continue;
		await logActivity(context, item.mapped.entry);
		await item.remove();
	}
	const isFull =
		events.length === MIGRATE_BATCH || doors.length === MIGRATE_BATCH;
	if (isFull)
		await context.scheduler.runAfter(0, internal.migrateLogs.migrateLogs, {
			dryRun: false,
		});
	return { ...report, done: !isFull, nextTable: null, continueCursor: null };
}

async function mapPersonEvents(
	context: MutationCtx,
	rows: Doc<"personEvents">[]
): Promise<Pending[]> {
	const pending: Pending[] = [];
	for (const row of rows) {
		const perk = await perkContextOf(
			context,
			row.kind === "perk" ? perkIdOf(row.meta) : undefined
		);
		pending.push({
			table: "personEvents",
			id: row._id,
			mapped: fromPersonEvent(row, perk),
			remove: () => context.db.delete(row._id),
		});
	}
	return pending;
}

/** The perk a `perk` row names: whether its id is a real `perks` id, and the
 *  perk's title when the perk still exists. */
async function perkContextOf(
	context: MutationCtx,
	perkId: string | undefined
): Promise<PerkContext | undefined> {
	if (perkId === undefined) return undefined;
	const perkReference = context.db.normalizeId("perks", perkId);
	if (perkReference === null) return { valid: false, title: undefined };
	const perk = await context.db.get(perkReference);
	return { valid: true, title: perk?.title };
}

async function mapDoorLogs(
	context: MutationCtx,
	rows: Doc<"doorLog">[]
): Promise<Pending[]> {
	const pending: Pending[] = [];
	for (const row of rows) {
		const person =
			row.personId === undefined
				? await peopleByEmail(context, row.email).first()
				: null;
		pending.push({
			table: "doorLog",
			id: row._id,
			mapped: fromDoorLog(row, person?._id),
			remove: () => context.db.delete(row._id),
		});
	}
	return pending;
}

function tally(pending: Pending[]): MigrateReport {
	const byKind: Record<string, number> = {};
	const failures: Failure[] = [];
	let moved = 0;
	for (const item of pending) {
		if (!item.mapped.ok) {
			failures.push({
				table: item.table,
				id: item.id,
				reason: item.mapped.reason,
			});
			continue;
		}
		moved += 1;
		byKind[item.mapped.entry.kind] =
			(byKind[item.mapped.entry.kind] ?? 0) + 1;
	}
	return {
		moved,
		byKind,
		failures,
		done: false,
		nextTable: null,
		continueCursor: null,
	};
}
