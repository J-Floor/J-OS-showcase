import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";

import type { ActivityEntry } from "./entry.ts";
import { MODULE_OF } from "./kinds.ts";
import { searchTextFor } from "./searchText.ts";

function actorOf(
	system: true | undefined,
	actorId: Id<"people"> | undefined
): "system" | "person" | "unknown" {
	if (system === true) return "system";
	return actorId === undefined ? "unknown" : "person";
}

/**
 * Append one activity row, in the caller's transaction, so the log never
 * says something happened that rolled back. The actor is `system` for a job
 * (`system: true`), `person` when `actorId` is set, and `unknown` for a
 * migrated row with no known actor. An entry must name one of the three.
 */
export async function logActivity(
	context: MutationCtx,
	entry: ActivityEntry
): Promise<Id<"activityLog">> {
	// `migrated` is a flag only: a migrated row without an actor is `unknown`,
	// the same as any entry with no actor.
	// oxlint-disable-next-line no-unused-vars -- the flag is stripped here so it never reaches db.insert
	const { system, migrated, at, ...fields } = entry;
	const row = {
		...fields,
		at: at ?? Date.now(),
		module: MODULE_OF[entry.kind],
		actor: actorOf(system, fields.actorId),
	};
	return context.db.insert("activityLog", {
		...row,
		searchText: await searchTextFor(context, row),
	});
}
