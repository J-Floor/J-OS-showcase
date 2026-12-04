import type { Trigger, Triggers } from "convex-helpers/server/triggers";

import { internal } from "../_generated/api";
import type { DataModel } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

import {
	LINK_SOURCE_TABLES,
	urlsBySource,
	type LinkSourceTable,
} from "./linkSources.ts";
import { verdictFor } from "./linkVerdicts.ts";

/** Move one document's refs from `before` to `after`: a URL no document
 *  holds any more loses its verdict, a URL never seen before gets a pending
 *  verdict and a check (`scheduleChecks: false` leaves the verdict pending for
 *  `linkSafety.recheckStale`). */
export async function syncLinkReferences(
	context: MutationCtx,
	sourceId: string,
	{ before, after }: { before: readonly string[]; after: readonly string[] },
	options: { scheduleChecks: boolean } = { scheduleChecks: true }
): Promise<void> {
	const removed = before.filter((url) => !after.includes(url));
	const added = after.filter((url) => !before.includes(url));
	for (const url of removed) {
		const reference = await context.db
			.query("linkRefs")
			.withIndex("by_source", (range) =>
				range.eq("sourceId", sourceId).eq("url", url)
			)
			.first();
		if (reference) await context.db.delete(reference._id);
		const other = await context.db
			.query("linkRefs")
			.withIndex("by_url", (range) => range.eq("url", url))
			.first();
		if (other) continue;
		const verdict = await verdictFor(context.db, url);
		if (verdict) await context.db.delete(verdict._id);
	}
	for (const url of added) {
		await context.db.insert("linkRefs", { url, sourceId });
		const verdict = await verdictFor(context.db, url);
		if (verdict) continue;
		await context.db.insert("linkVerdicts", { url });
		if (options.scheduleChecks)
			await context.scheduler.runAfter(0, internal.linkSafety.check, {
				url,
			});
	}
}

export function registerLinkTriggers(triggers: Triggers<DataModel>): void {
	for (const table of LINK_SOURCE_TABLES)
		triggers.register(table, linkTrigger(urlsBySource[table]));
}

/** Keep one table's refs in step with the URLs of its documents. */
function linkTrigger(
	urlsOf: (doc: never) => string[]
): Trigger<MutationCtx, DataModel, LinkSourceTable> {
	const urls = urlsOf as (doc: unknown) => string[];
	return async (context, change) => {
		const before = change.oldDoc ? urls(change.oldDoc) : [];
		const after = change.newDoc ? urls(change.newDoc) : [];
		await syncLinkReferences(context, change.id, { before, after });
	};
}
