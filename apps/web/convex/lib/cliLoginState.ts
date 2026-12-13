// Where a CLI login request stands. Every reader of a `cliLogins` row (the
// board's page and decision, the CLI poll's claim, the spend) reads it here.
import type { Doc } from "../_generated/dataModel";

export type LoginState =
	| "pending"
	| "approved"
	| "expired"
	| "used"
	| "denied"
	| "unknown";

/** Where a request stands at `now`. "approved" is approved but not yet collected by the CLI; "used" means the CLI collected it. */
export function loginStateOf(
	row: Doc<"cliLogins"> | null,
	now: number
): LoginState {
	if (row === null) return "unknown";
	if (row.sessionId !== undefined) return "used";
	if (row.denied === true) return "denied";
	// An approval the CLI did not collect in time signs nobody in.
	if (row.expiresAt <= now) return "expired";
	if (row.approvedBy !== undefined) return "approved";
	return "pending";
}
