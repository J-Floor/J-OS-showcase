import { invariant } from "@j-os/result";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./lib/functions.ts";
import {
	LINK_SOURCE_TABLES,
	MAX_URLS_PER_SOURCE,
	type LinkSourceTable,
	urlsBySource,
} from "./lib/linkSources.ts";
import { syncLinkReferences } from "./lib/linkTriggers.ts";
import { verdictFor } from "./lib/linkVerdicts.ts";
import { clearable } from "./lib/validate.ts";

const PAGE_SIZE = 20;
const REFERENCES_PER_DOCUMENT = MAX_URLS_PER_SOURCE + 1;

/**
 * One-off: fill `linkRefs` and `linkVerdicts` from the URLs the documents
 * already hold, one table and one cursor page of 20 documents per
 * transaction. A real run schedules the next page, then the next table; no
 * per-URL check is scheduled (a page could hold thousands of new URLs). New
 * URLs get a pending verdict, and once the last table is done one
 * `linkSafety.recheckStale` checks them in batches. A venture link that
 * already carries `threat` / `checkedAt` seeds its verdict from them.
 * A dry run writes and schedules nothing and reports one page: pass
 * `nextTable` and `continueCursor` back as `table` and `cursor` to walk the
 * chain until `isDone`.
 *
 *   bunx convex run backfillLinkReferences:run '{"dryRun":true}' --prod
 *   bunx convex run backfillLinkReferences:run '{"dryRun":true,"table":"<nextTable>","cursor":"<continueCursor>"}' --prod  # until isDone
 *   bunx convex run backfillLinkReferences:run '{"dryRun":false}' --prod
 *   bunx convex run backfillLinkReferences:run '{"dryRun":true}' --prod  # 0 refs, every table
 */
export const run = internalMutation({
	args: {
		dryRun: v.boolean(),
		table: v.optional(v.string()),
		cursor: clearable(v.string()),
	},
	handler: async (
		context,
		{ dryRun: isDryRun, table: tableName, cursor }
	) => {
		const table = LINK_SOURCE_TABLES.find(
			(name) => name === (tableName ?? LINK_SOURCE_TABLES[0])
		);
		invariant(table, `Unknown link source table: ${tableName ?? ""}`);
		const page = await context.db.query(table).paginate({
			cursor: cursor ?? null,
			numItems: PAGE_SIZE,
		});
		let created = 0;
		for (const doc of page.page)
			created += await seedDocumentLinks(context, table, doc, isDryRun);
		// oxlint-disable-next-line eslint/no-console -- migration progress for the operator
		console.log(
			`[backfillLinkReferences] ${table}: ${String(page.page.length)} docs, ${String(created)} new refs`
		);
		const followingTable = LINK_SOURCE_TABLES.at(
			LINK_SOURCE_TABLES.indexOf(table) + 1
		);
		const nextTable = page.isDone ? followingTable : table;
		const continueCursor = page.isDone ? null : page.continueCursor;
		const isDone = nextTable === undefined;
		if (!isDryRun) {
			await (isDone
				? context.scheduler.runAfter(
						0,
						internal.linkSafety.recheckStale,
						{}
					)
				: context.scheduler.runAfter(
						0,
						internal.backfillLinkReferences.run,
						{
							dryRun: false,
							table: nextTable,
							cursor: continueCursor,
						}
					));
		}
		return {
			table,
			refs: created,
			isDone,
			nextTable: nextTable ?? null,
			continueCursor,
		};
	},
});

/** Bring one document's refs up to date; returns how many refs it lacked. */
async function seedDocumentLinks(
	context: MutationCtx,
	table: LinkSourceTable,
	doc: Doc<LinkSourceTable>,
	isDryRun: boolean
): Promise<number> {
	const urls = (urlsBySource[table] as (doc: unknown) => string[])(doc);
	const stored = await context.db
		.query("linkRefs")
		.withIndex("by_source", (range) => range.eq("sourceId", doc._id))
		.take(REFERENCES_PER_DOCUMENT);
	const existing = stored.map((reference) => reference.url);
	if (!isDryRun) {
		if (table === "people")
			await seedVentureVerdicts(context, doc as Doc<"people">, urls);
		await syncLinkReferences(
			context,
			doc._id,
			{ before: existing, after: urls },
			{
				scheduleChecks: false,
			}
		);
	}
	return urls.filter((url) => !existing.includes(url)).length;
}

/** Copy the verdict a person's venture links already carry into `linkVerdicts`, unless a row already holds a result (a pending row gets it). */
async function seedVentureVerdicts(
	context: MutationCtx,
	person: Doc<"people">,
	urls: readonly string[]
): Promise<void> {
	const links = (person.venture?.links ?? []).filter(
		(link) =>
			urls.includes(link.url) &&
			(link.checkedAt !== undefined || link.threat !== undefined)
	);
	for (const link of links) {
		const row = await verdictFor(context.db, link.url);
		if (row) {
			const isPending =
				row.checkedAt === undefined && row.threat === undefined;
			if (isPending)
				await context.db.patch(row._id, {
					threat: link.threat,
					checkedAt: link.checkedAt,
				});
			continue;
		}
		await context.db.insert("linkVerdicts", {
			url: link.url,
			...(link.threat !== undefined && { threat: link.threat }),
			...(link.checkedAt !== undefined && { checkedAt: link.checkedAt }),
		});
	}
}
