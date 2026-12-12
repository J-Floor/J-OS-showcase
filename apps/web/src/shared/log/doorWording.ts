import type { ActivityDetails } from "../../../convex/lib/activity/details.ts";
import type { LogEntry } from "../../../convex/lib/activity/read.ts";
import type { LockSlot } from "../../../convex/lib/doorLocks.ts";
import { slotInfo } from "../doors/lockSlots.ts";
import { MS_PER_SECOND } from "../time.ts";

/**
 * Every word about a door in a history: the person's timeline and the board's
 * door log both read from here, so neither can name an operation, an outcome
 * or a door differently. Each surface keeps its own form: the outcome column
 * wants a short word, the timeline wants sentences.
 */

/** The door outcome a log row can carry, keyed on the activity log's own type,
 *  one word per member. `satisfies` makes a missing or stale key a compile
 *  error here, not a word that quietly never shows. */
type DoorOutcome = NonNullable<LogEntry["outcome"]>;

/** The short outcome word for the door log's outcome column. */
export const OUTCOME_LABEL = {
	ok: "Ok",
	partial: "Partial",
	failed: "Failed",
	"dry-run": "Dry run",
	busy: "Busy",
} as const satisfies Record<DoorOutcome, string>;

/** A door audit row records the override it moved to. */
// dry-ignore -- same if-then-ternary shape as booleanSegment in the design system Table filter, but it words a door override and that one maps a filter value
export function doorEventLabel(override: unknown): string {
	if (override === "force_off") return "Door access blocked by the board";
	return override === "force_on"
		? "Door access forced open by the board"
		: "Door override cleared — back to normal rules";
}

/** "the Downstairs door", worded from the Space page's own door labels so the
 *  timeline and the unlock buttons never name a door differently. */
function doorName(slot: LockSlot | undefined): string {
	return slot === undefined ? "a door" : `the ${slotInfo(slot).label} door`;
}

/** A door action whose outcome was never recorded: it names the operation and
 *  the door, and says the result is unknown rather than implying either way. */
export function doorActionUnrecorded(
	action: "unlock" | "lock",
	slot: LockSlot | undefined
): string {
	const noun = action === "lock" ? "Lock" : "Unlock";
	return `${noun} of ${doorName(slot)} (result not recorded)`;
}

/** A door the person unlocked or locked from the app. A failed one says so:
 *  "Unlocked" on a door that never opened would be a false alibi. */
export function doorActionLabel(
	action: "unlock" | "lock",
	slot: LockSlot | undefined,
	outcome: keyof typeof OUTCOME_LABEL
): string {
	if (outcome === "busy")
		return `Tried to ${action} ${doorName(slot)} — the lock was still busy`;
	if (outcome !== "ok")
		return `Tried to ${action} ${doorName(slot)} — failed`;
	return `${action === "lock" ? "Locked" : "Unlocked"} ${doorName(slot)}`;
}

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

/** A non-ok outcome as a phrase in a sentence: "failed", "dry run". */
const OUTCOME_PHRASE: Record<
	Exclude<keyof typeof OUTCOME_LABEL, "ok">,
	string
> = {
	partial: "partial",
	failed: "failed",
	"dry-run": "dry run",
	busy: "busy",
};

/** A grant or revoke of door access, worded by its outcome: a failed or
 *  dry-run grant must not read "Granted". */
export function doorAccessLabel(
	isGrant: boolean,
	outcome: keyof typeof OUTCOME_LABEL | undefined
): string {
	if (outcome === undefined)
		return `${isGrant ? "Grant" : "Revoke"} of door access (result not recorded)`;
	const noun = isGrant ? "Granted" : "Revoked";
	if (outcome === "ok") return `${noun} door access`;
	return `${isGrant ? "Grant" : "Revoke"} of door access — ${OUTCOME_PHRASE[outcome]}`;
}
