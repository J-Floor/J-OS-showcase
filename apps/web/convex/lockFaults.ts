// What is wrong with each configured lock, kept between door polls. The rules
// are in `lib/lockFault.ts`; this stores the state and feeds the machine.
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { readRecentAttempts } from "./doorLog.ts";
import { unresponsiveSlots } from "./lib/doorActuation.ts";
import type { LockStatus } from "./lib/doorProvider.ts";
import { internalMutation, internalQuery } from "./lib/functions.ts";
import {
	batteryCleared,
	HEALTHY,
	transition,
	type LockFaultEvent,
	type LockFaultPhase,
} from "./lib/lockFault.ts";
import { doorAlertKey } from "./opsAlerts.ts";
import { lockBattery, lockSlot } from "./schema.ts";

/** More locks than the space will ever have: bounds the table reads. */
const MAX_LOCKS = 50;

/** Every stored lock row, bounded by `MAX_LOCKS`. */
export async function readLockFaults(context: QueryCtx): Promise<LockRow[]> {
	return context.db.query("lockFaults").take(MAX_LOCKS);
}

type Attempts = Awaited<ReturnType<typeof readRecentAttempts>>;
type LockRow = Doc<"lockFaults">;

/** One lock's step in one poll. */
export type LockFaultChange = {
	lockId: string;
	name: string;
	before: LockFaultPhase;
	after: LockFaultPhase;
};

/** Whether the lock's door still moves for the app's commands. A lock the app
 *  does not manage gets no commands, so nothing says it does not. */
function respondsToApp(
	attempts: Attempts,
	slot: LockStatus["slot"],
	attemptsSince: number
): boolean {
	const counted = attempts.filter((attempt) => attempt.at > attemptsSince);
	return slot === undefined || !unresponsiveSlots(counted).includes(slot);
}

/** The entries of `record` that are set. */
function setOnly<Fields extends object>(record: Fields) {
	return Object.fromEntries(
		Object.entries(record).filter(([, value]) => value !== undefined)
	) as { [Key in keyof Fields]?: Exclude<Fields[Key], undefined> };
}

/** What a stored row keeps of the provider's last successful read: that read's
 *  own, or, on a failed read, the stored one. */
type LastRead = { online?: boolean | undefined; readAt?: number | undefined };

/** Takes one lock's step and stores where it ended. */
async function advanceLock(
	context: MutationCtx,
	step: {
		lock: Pick<LockStatus, "lockId" | "name" | "slot">;
		row: LockRow | undefined;
		event: LockFaultEvent;
		lastRead: LastRead;
		at: number;
	}
): Promise<LockFaultChange> {
	const { lock, row, event, lastRead, at } = step;
	const { lockId, name, slot } = lock;
	const before = row?.fault ?? HEALTHY;
	const after = transition(before, event);
	const isCleared = batteryCleared(before, after);
	const attemptsSince = isCleared ? at : row?.attemptsSince;
	const fields = {
		lockId,
		name,
		...(slot && { slot }),
		fault: after,
		responding: isCleared || event.responding,
		...setOnly({ attemptsSince, ...lastRead }),
	};
	await (row
		? context.db.replace(row._id, fields)
		: context.db.insert("lockFaults", fields));
	return { lockId, name, before: before.phase, after: after.phase };
}

/** Drops a lock taken out of the configuration, and what the board was told
 *  about it, so its weekly reminder stops. */
async function forget(context: MutationCtx, row: LockRow): Promise<void> {
	await context.db.delete(row._id);
	const alert = await context.db
		.query("opsAlerts")
		.withIndex("by_key", (range) =>
			range.eq("key", doorAlertKey(row.lockId))
		)
		.unique();
	if (alert) await context.db.delete(alert._id);
}

/**
 * One door poll: every lock takes a step of its fault machine. `locks` is the
 * provider's reading, or null when the read failed; the stored locks then
 * step on the app's attempts alone.
 */
export const advance = internalMutation({
	args: {
		locks: v.union(
			v.array(
				v.object({
					lockId: v.string(),
					name: v.string(),
					online: v.boolean(),
					serverState: v.number(),
					slot: v.optional(lockSlot),
					battery: v.optional(lockBattery),
				})
			),
			v.null()
		),
		at: v.number(),
	},
	handler: async (context, { locks, at }): Promise<LockFaultChange[]> => {
		const attempts = await readRecentAttempts(context);
		const rows = await readLockFaults(context);
		const changes: LockFaultChange[] = [];
		if (locks === null) {
			// A failed read steps each stored lock on the app's attempts alone.
			for (const row of rows) {
				const event: LockFaultEvent = {
					type: "READ_FAILED",
					responding: respondsToApp(
						attempts,
						row.slot,
						row.attemptsSince ?? 0
					),
				};
				changes.push(
					await advanceLock(context, {
						lock: row,
						row,
						event,
						lastRead: { online: row.online, readAt: row.readAt },
						at,
					})
				);
			}
			return changes;
		}
		for (const lock of locks) {
			const row = rows.find(
				(candidate) => candidate.lockId === lock.lockId
			);
			const event: LockFaultEvent = {
				type: "READ",
				online: lock.online,
				battery: lock.battery,
				responding: respondsToApp(
					attempts,
					lock.slot,
					row?.attemptsSince ?? 0
				),
				at,
			};
			changes.push(
				await advanceLock(context, {
					lock,
					row,
					event,
					lastRead: { online: lock.online, readAt: at },
					at,
				})
			);
		}
		const configured = new Set(locks.map((lock) => lock.lockId));
		for (const row of rows)
			if (!configured.has(row.lockId)) await forget(context, row);
		return changes;
	},
});

/** The locks whose door did not move for the app's last commands, as of the
 *  last poll. */
export const unresponsiveLockIds = internalQuery({
	args: {},
	handler: async (context): Promise<string[]> => {
		const rows = await readLockFaults(context);
		return rows.filter((row) => !row.responding).map((row) => row.lockId);
	},
});

/** The stored row of the lock on one door, if any. */
function rowOf(rows: LockRow[], slot: LockStatus["slot"]) {
	return rows.find((row) => row.slot === slot);
}

/** Marks the door on one slot as responding: an app command moved it. Only
 *  `responding` changes; the fault phase is left to the next poll. A slot with
 *  no row is left alone. */
export const markResponding = internalMutation({
	args: { slot: lockSlot },
	handler: async (context, args): Promise<null> => {
		const row = rowOf(await readLockFaults(context), args.slot);
		if (row && !row.responding)
			await context.db.patch(row._id, { responding: true });
		return null;
	},
});
