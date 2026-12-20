// When a failed provider read of a door may be answered `offline`: a pure rule
// over what the server already knows (`lockFaults`, `doorPositionCache`). The
// rule lives here, so `doorActions.doorPosition` only reads the facts and
// answers.
import type { DoorPosition } from "./doorProvider.ts";
import type { StoredLockCondition } from "./lockFault.ts";

/** How old an offline reading may be and still answer for the lock.
 *  The poll runs every 10 minutes, so this is three missed polls. */
export const OFFLINE_READ_MAX_AGE_MS = 1_800_000;

/** What the server knows about one door when its read fails. */
export type OfflineEvidence = {
	/** The lock's condition from its stored row (`storedLockCondition`). */
	condition: StoredLockCondition;
	/** When the poll last read the lock (`lockFaults.readAt`), if it did. */
	readAt: number | undefined;
	/** The newest cached position of the door, including the marker an
	 *  accepted action leaves; null when the door was never read. */
	lastPosition: { position: DoorPosition; checkedAt: number } | null;
};

/** The newest thing the server knows: the door's cached reading when it is
 *  newer than the poll's read, otherwise the poll's read. Undefined when the
 *  door was never read either way. */
function newestEvidence({
	condition,
	readAt,
	lastPosition,
}: OfflineEvidence): { isOffline: boolean; at: number } | undefined {
	if (
		lastPosition !== null &&
		(readAt === undefined || lastPosition.checkedAt > readAt)
	)
		return {
			isOffline: lastPosition.position === "offline",
			at: lastPosition.checkedAt,
		};
	if (readAt === undefined) return undefined;
	return { isOffline: condition === "offline", at: readAt };
}

/**
 * Whether a failed read of a door may be answered `offline`: the newest
 * evidence says offline, is under {@link OFFLINE_READ_MAX_AGE_MS} old, and the
 * clock has not gone back past it. So a card's own offline reading counts
 * before the next poll sees it, and an accepted action, which leaves a newer
 * `unknown` marker, ends the answer.
 */
export function mayAnswerOffline(
	evidence: OfflineEvidence,
	now: number
): boolean {
	const newest = newestEvidence(evidence);
	if (newest === undefined || !newest.isOffline) return false;
	const age = now - newest.at;
	return age >= 0 && age < OFFLINE_READ_MAX_AGE_MS;
}
