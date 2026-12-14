import type { ActivityDetails } from "../../../convex/lib/activity/details.ts";
import { MS_PER_SECOND } from "../time.ts";

/**
 * How a door row's detail line reads, and the reason a door row was written. The row's title
 * (the operation, the door, the outcome) is `convex/lib/activity/titles.ts`.
 */

/** The door's reaction to an app action, as a detail line. Both times come
 *  from the server, so there is no clock skew. `N.Ns` once the door reacted,
 *  `No response` when it never did, `Waiting…` while it is still watched, and
 *  empty for a row with no attempt (grants, revokes, refusals, and rows written
 *  before the door's reaction was watched). */
export function doorReactionText(
	details: Extract<ActivityDetails, { type: "door" }>
): string {
	switch (details.actuation) {
		case "actuated":
			return details.actuatedAt === undefined ||
				details.requestedAt === undefined
				? ""
				: `${((details.actuatedAt - details.requestedAt) / MS_PER_SECOND).toFixed(1)}s`;
		case "unconfirmed":
			return "No response";
		case "accepted":
			return "Waiting…";
		default:
			return "";
	}
}

/** The board name of each reason a door row was written, one per trigger in
 *  the door details, so a new trigger fails to compile here until it has a word. */
export const DOOR_TRIGGER_LABEL = {
	cron: "Cron",
	lifecycle: "Lifecycle",
	override: "Override",
	onboarding: "Onboarding",
	resend: "Resend",
	gc: "GC",
	app: "App",
	switchover: "Switchover",
} as const satisfies Record<
	Extract<ActivityDetails, { type: "door" }>["trigger"],
	string
>;
