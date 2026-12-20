// Internal functions behind the app's door buttons (`doorActions.unlockDoor` /
// `doorActions.lockDoor`) and its door-position read (`doorActions.doorPosition`). Runs in the default Convex runtime (no "use node"), so it
// can read the database the "use node" actions in `doorActions.ts` cannot.
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalQuery } from "./_generated/server";
import { DOOR_KIND } from "./lib/activity/doorDetail.ts";
import { currentDoorPerson } from "./lib/currentPerson.ts";
import type { LockSlot } from "./lib/doorLocks.ts";
import type { DoorPosition } from "./lib/doorProvider.ts";
import { internalMutation } from "./lib/functions.ts";
import { storedLockCondition } from "./lib/lockFault.ts";
import type { OfflineEvidence } from "./lib/offlineAnswer.ts";
import { readLockFaults } from "./lockFaults.ts";
import { doorAction, doorPosition, lockSlot } from "./schema.ts";

type DoorPerson = { email: string; personId: Id<"people"> };

type DoorActionWho = DoorPerson & {
	/** Until when a repeat is blocked: when this person last successfully did
	 *  THIS action (`args.action`) on THIS door (`args.lock`) from the app, plus
	 *  that row's `durationMs` (a row without one blocks nothing), for the
	 *  per-door, per-action debounce. Read from the NEWEST ok row for the door —
	 *  an exact index lookup on `personId + slot + outcome "ok"` in `activityLog`,
	 *  `slot` being set ONLY on app unlock/lock rows (see `doorLog.recordAttempt`),
	 *  so a grant/revoke row never carries a slot and can never match. That newest
	 *  row counts only if its `kind` equals the requested action's: locking
	 *  right after an unlock (or the reverse) is a new intent, not a repeat. A
	 *  successful action on the OTHER door does not count either, so tapping
	 *  downstairs then upstairs within the window opens both. Undefined
	 *  otherwise. */
	lastSameActionUntil: number | undefined;
};

/**
 * Auth context for the app's door buttons (unlock and lock): everyone the door
 * is open for — `doorOpensFor(person, now)`, guests included — and
 * nobody else, whatever their tier; the board's force_off wins here as
 * everywhere. One of TWO gates: the client's UnlockCard shows the card only
 * while `doorOpensFor(person, now)` — the same check — which only spares
 * everyone else a button this would refuse. `lock` + `action` scope the
 * debounce to that door and that action: see
 * {@link DoorActionWho.lastSameActionUntil}.
 */
export const doorActionContext = internalQuery({
	args: {
		lock: lockSlot,
		action: doorAction,
	},
	handler: async (context, args): Promise<DoorActionWho | null> => {
		const person = await currentDoorPerson(context);
		if (!person) return null;

		const last = await context.db
			.query("activityLog")
			.withIndex("by_personId_and_slot_and_outcome_and_at", (range) =>
				range
					.eq("personId", person._id)
					.eq("slot", args.lock)
					.eq("outcome", "ok")
			)
			.order("desc")
			.first();
		const durationMs =
			last?.details.type === "door" ? last.details.durationMs : undefined;

		return {
			email: person.email,
			personId: person._id,
			lastSameActionUntil:
				last?.kind === DOOR_KIND[args.action]
					? last.at + (durationMs ?? 0)
					: undefined,
		};
	},
});

/** Whether the caller may read door positions: the door opens for them. */
// oxlint-disable-next-line unicorn-consistent-boolean-name -- a Convex query reference, not a boolean: the name reads as the question it answers
export const canSeeDoorPosition = internalQuery({
	args: {},
	handler: async (context): Promise<boolean> =>
		(await currentDoorPerson(context)) !== null,
});

/** The cached bolt position for a door, or null when there is none, it was
 *  checked before `freshSince`, or an accepted action cleared it. */
export const readDoorPositionCache = internalQuery({
	args: { slot: lockSlot, freshSince: v.number() },
	handler: async (context, args): Promise<DoorPosition | null> => {
		const row = await context.db
			.query("doorPositionCache")
			.withIndex("by_slot", (range) => range.eq("slot", args.slot))
			.first();
		return row && row.checkedAt >= args.freshSince && row.cleared !== true
			? row.position
			: null;
	},
});

/** What the server knows about one door when its provider read fails, read
 *  in one call so the facts are one snapshot: the stored condition and read
 *  time of its lock (`lockFaults`), and the newest cached check of the door.
 *  A cleared row counts, as `unknown`: it is newer than the poll's read. */
export const offlineEvidence = internalQuery({
	args: { slot: lockSlot },
	handler: async (context, args): Promise<OfflineEvidence> => {
		const lockRows = await readLockFaults(context);
		const lockRow = lockRows.find((row) => row.slot === args.slot);
		const cacheRow = await context.db
			.query("doorPositionCache")
			.withIndex("by_slot", (range) => range.eq("slot", args.slot))
			.first();
		return {
			condition: storedLockCondition(lockRow),
			readAt: lockRow?.readAt,
			lastPosition: cacheRow
				? { position: cacheRow.position, checkedAt: cacheRow.checkedAt }
				: null,
		};
	},
});

/** When the provider last failed to read a door, if that was after
 *  `newerThan`; null otherwise. */
export const recentReadFailure = internalQuery({
	args: { slot: lockSlot, newerThan: v.number() },
	handler: async (context, args): Promise<number | null> => {
		const row = await context.db
			.query("doorReadFailures")
			.withIndex("by_slot", (range) => range.eq("slot", args.slot))
			.first();
		return row && row.failedAt > args.newerThan ? row.failedAt : null;
	},
});

/** The one cached bolt-position row for a door, if any. */
async function cachedPositionRow(
	context: QueryCtx,
	slot: LockSlot
): Promise<Doc<"doorPositionCache"> | null> {
	return await context.db
		.query("doorPositionCache")
		.withIndex("by_slot", (range) => range.eq("slot", slot))
		.unique();
}

/** Deletes a door's stored failure, if any: something newer (a read, an
 *  accepted action, a later failure) answers for the door now. */
async function forgetFailure(context: MutationCtx, slot: LockSlot) {
	const row = await context.db
		.query("doorReadFailures")
		.withIndex("by_slot", (range) => range.eq("slot", slot))
		.unique();
	if (row) await context.db.delete(row._id);
}

/** Records that the provider failed to read a door just now, in place of the
 *  door's earlier failure. */
export const recordReadFailure = internalMutation({
	args: { slot: lockSlot, failedAt: v.number() },
	handler: async (context, args): Promise<null> => {
		await forgetFailure(context, args.slot);
		await context.db.insert("doorReadFailures", args);
		return null;
	},
});

/** Upserts the cached bolt position for a door: one row per slot. A read
 *  that reached the provider also forgets the door's stored failure. */
export const writeDoorPositionCache = internalMutation({
	args: { slot: lockSlot, position: doorPosition, checkedAt: v.number() },
	handler: async (context, args): Promise<null> => {
		const row = await cachedPositionRow(context, args.slot);
		await (row
			? context.db.patch(row._id, {
					position: args.position,
					checkedAt: args.checkedAt,
					cleared: undefined,
				})
			: context.db.insert("doorPositionCache", args));
		await forgetFailure(context, args.slot);
		return null;
	},
});

/** What an accepted action does to a door's cache: marks it cleared, stamped
 *  now, so the next read asks the provider and a later failed read cannot be answered from a poll that
 *  predates the action, and forgets the door's stored failure. */
export const clearDoorPositionCache = internalMutation({
	args: { slot: lockSlot },
	handler: async (context, args): Promise<null> => {
		const cleared = {
			position: "unknown" as const,
			checkedAt: Date.now(),
			cleared: true,
		};
		const row = await cachedPositionRow(context, args.slot);
		await (row
			? context.db.patch(row._id, cleared)
			: context.db.insert("doorPositionCache", {
					slot: args.slot,
					...cleared,
				}));
		await forgetFailure(context, args.slot);
		return null;
	},
});
