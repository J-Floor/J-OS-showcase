import type { Infer } from "convex/values";

import { doorLogOperation, doorLogTrigger } from "../../schema.ts";
import type { StoredAttempt } from "../doorActuation.ts";
import { doorMessages } from "../errors/door.ts";
import type { EventType } from "../lifecycleTypes.ts";

import type { ActivityKind } from "./kinds.ts";

/** The activity kind each door operation is written under. Shared by the
 *  writers (`doorLog.ts`) and the migration (`fromLegacy.ts`). */
export const DOOR_KIND = {
	grant: "door.grant",
	revoke: "door.revoke",
	unlock: "door.unlock",
	lock: "door.lock",
} as const satisfies Record<Infer<typeof doorLogOperation>, ActivityKind>;

/** One attempt as the Doors card follows it. */
export type DoorAttemptView = StoredAttempt & { durationMs: number };

/** The attempt a door row's fields hold, or null when any of the three
 *  needed fields is missing. Shared by the activity log reads and the legacy
 *  `doorLog` reads, so both answer the same way. */
export function attemptView(row: {
	actuation?: StoredAttempt["actuation"];
	requestedAt?: number;
	durationMs?: number;
	actuatedAt?: number;
}): DoorAttemptView | null {
	if (
		row.actuation === undefined ||
		row.requestedAt === undefined ||
		row.durationMs === undefined
	)
		return null;
	return {
		actuation: row.actuation,
		requestedAt: row.requestedAt,
		durationMs: row.durationMs,
		...(row.actuatedAt !== undefined && { actuatedAt: row.actuatedAt }),
	};
}

/** Door `detail` text the server builds from constants: the `doorMessages`
 *  sentences and two fixed app strings. Anything else is not kept. */
const SYSTEM_DOOR_DETAILS: ReadonlySet<string> = new Set([
	...Object.values(doorMessages),
	"offline",
	"still carrying out the previous command",
	"MERGE",
]);

/** A lifecycle row's detail is the event type name, written by the server.
 *  Typed by the machine's event union, so a new event must be listed here. */
const LIFECYCLE_EVENTS: Record<EventType, true> = {
	APPROVE_GUEST: true,
	APPROVE_MEMBER: true,
	DENY: true,
	EXTEND_WINDOW: true,
	GRANT_CORE: true,
	IMPORT: true,
	KICK_OUT: true,
	MARK_LEFT: true,
	ONBOARDING_PROGRESSED: true,
	PROMOTE_TO_BOARD: true,
	PROMOTE_TO_MEMBER: true,
	RE_ADMIT: true,
	REAPPLY: true,
	REVOKE_CORE: true,
	SET_ROLE: true,
	SET_SCORE: true,
	UNDENY: true,
	VERIFY_EMAIL: true,
	WINDOW_EXPIRED: true,
};

/**
 * The one rule for a door row's free-text `detail`, applied by the writer and
 * by the migration alike. Kept only when it is system text. Never kept for an
 * `override` row (the board member's own reason), and never kept when it is
 * raw provider error text.
 */
export function keptDoorDetail(
	trigger: Infer<typeof doorLogTrigger>,
	detail: string | undefined
): string | undefined {
	if (detail === undefined || trigger === "override") return undefined;
	const isSystem =
		SYSTEM_DOOR_DETAILS.has(detail) ||
		(trigger === "lifecycle" && Object.hasOwn(LIFECYCLE_EVENTS, detail));
	return isSystem ? detail : undefined;
}
