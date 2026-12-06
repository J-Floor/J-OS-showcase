import type { RosterAction } from "../../../../convex/lib/rosterDecisions.ts";
import type { PersonRow } from "../../../../convex/people.ts";
import type { ActionDescriptor } from "../../../shared/actions/shortcuts.ts";

/**
 * A roster action's availability and disabled reason, as the backend decided
 * them for the row (`PersonRow.actions`, built from the machine). The view
 * shows the decision; it does not make it.
 */
export function decidedBy(
	action: RosterAction
): Pick<ActionDescriptor<PersonRow>, "can" | "disabledReason"> {
	return {
		can: (person) => person.actions[action].allowed,
		disabledReason: (person) => {
			const decision = person.actions[action];
			return decision.allowed ? null : decision.reason;
		},
	};
}
