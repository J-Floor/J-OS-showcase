import type { Doc } from "../convex/_generated/dataModel";
import { rowDecisions } from "../convex/lib/rosterDecisions.ts";
import type { PersonRow } from "../convex/people.ts";

/** A test row with the fields the backend decides (`withStatus`), computed
 *  by the same function the backend uses, so a fixture cannot invent a
 *  decision the backend would not make. */
export function withRowDecisions<
	Row extends Pick<
		Doc<"people">,
		"tier" | "stage" | "formerReason" | "board"
	>,
>(
	row: Row,
	names: { hostName?: string; noteAuthorNames?: Record<string, string> } = {}
): Row &
	Pick<
		PersonRow,
		"actions" | "group" | "canSetHost" | "hostName" | "noteAuthorNames"
	> {
	return {
		...row,
		...rowDecisions(row),
		...(names.hostName !== undefined && { hostName: names.hostName }),
		noteAuthorNames: names.noteAuthorNames ?? {},
	};
}
