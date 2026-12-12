import type { Doc } from "../convex/_generated/dataModel";

/** The writer-facing fields of one activityLog row. An absent field is
 *  `undefined`, so a test lists every field and the absent ones show. */
export function activityRowShape(row: Doc<"activityLog">) {
	return {
		kind: row.kind,
		actor: row.actor,
		actorId: row.actorId,
		personId: row.personId,
		entity: row.entity,
		related: row.related,
		label: row.label,
		details: row.details,
	};
}
