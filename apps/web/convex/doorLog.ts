import { v, type Infer } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { DOOR_KIND, keptDoorDetail } from "./lib/activity/doorDetail.ts";
import type { ActivityEntry } from "./lib/activity/entry.ts";
import { logActivity } from "./lib/activity/log.ts";
import {
	CONFIRM_POLL_MS,
	CONFIRM_WINDOW_MS,
	type AttemptOutcome,
	attemptState,
	storedAttempt,
	transition,
	type ActuationEvent,
	type ActuationState,
} from "./lib/doorActuation.ts";
import type { LockSlot } from "./lib/doorLocks.ts";
import { internalMutation, internalQuery } from "./lib/functions.ts";
import {
	doorAction,
	doorActuation,
	doorLogOperation,
	doorLogRow,
	doorPosition,
	lockSlot,
} from "./schema.ts";

/** A door row `record` writes. Only what the activity row keeps: a person's
 *  name or email is not stored on a door row, so the callers do not send one. */
export const doorLogRecordRow = v.object({
	operation: doorLogOperation,
	trigger: doorLogRow.fields.trigger,
	detail: v.optional(v.string()),
	personId: v.id("people"),
	lockNames: v.array(v.string()),
	outcome: doorLogRow.fields.outcome,
	actorId: v.optional(v.id("people")),
	slot: v.optional(lockSlot),
	durationMs: v.optional(v.number()),
});

/** The door kinds, each written under its own `door.*` activity kind. */
type DoorKind = (typeof DOOR_KIND)[keyof typeof DOOR_KIND];

/** The fields a door entry carries. The four door kinds share one shape, so
 *  one type checks the fields for whichever kind `DOOR_KIND` names. */
type DoorEntryFields = DistributiveOmit<
	Extract<ActivityEntry, { kind: "door.grant" }>,
	"kind"
>;

/** `Omit` applied to each member of a union, so the actor branches survive. */
type DistributiveOmit<Member, Key extends PropertyKey> = Member extends unknown
	? Omit<Member, Key>
	: never;

/** A door's activity entry. The only cast in the door writers: `kind` is one
 *  of the four door kinds, and every one of them takes `DoorEntryFields`. */
function doorEntry(kind: DoorKind, fields: DoorEntryFields): ActivityEntry {
	return { ...fields, kind } as ActivityEntry;
}

/** Writes one door row as its `door.*` activity row. A row with no `actorId`
 *  is a job's (the revoke), so its actor is `system`. `detail` is kept by the
 *  same rule the migration uses (`keptDoorDetail`). */
async function logDoorRow(
	context: MutationCtx,
	row: Infer<typeof doorLogRecordRow>
): Promise<void> {
	const detail = keptDoorDetail(row.trigger, row.detail);
	await logActivity(
		context,
		doorEntry(DOOR_KIND[row.operation], {
			...(row.actorId === undefined
				? { system: true as const }
				: { actorId: row.actorId }),
			personId: row.personId,
			...(row.lockNames.length > 0 && {
				label: row.lockNames.join(", "),
			}),
			...(row.slot !== undefined && { slot: row.slot }),
			outcome: row.outcome,
			details: {
				type: "door" as const,
				trigger: row.trigger,
				lockNames: row.lockNames,
				...(detail !== undefined && { detail }),
				...(row.durationMs !== undefined && {
					durationMs: row.durationMs,
				}),
			},
		})
	);
}

/** Append one or more door-log rows, as `door.*` activity rows. */
export const record = internalMutation({
	args: { rows: v.array(doorLogRecordRow) },
	handler: async (context, { rows }): Promise<null> => {
		for (const row of rows) await logDoorRow(context, row);
		return null;
	},
});

/** What every poll and the timeout carry: what the row does not store. `id`
 *  is an activity row. */
export const attemptChain = v.object({
	// legacy:start door-attempt-chain
	// A `doorLog` id queued before the move is still accepted, and does nothing.
	// legacy:replace id: v.id("activityLog"),
	id: v.union(v.id("activityLog"), v.id("doorLog")),
	// legacy:end door-attempt-chain
	action: doorAction,
	positionBefore: doorPosition,
});
type AttemptChain = Infer<typeof attemptChain>;

/**
 * Writes the activity row for an app unlock or lock the provider accepted:
 * the attempt the Doors card follows (`attempt`). While the door has not
 * been seen to react (`accepted`), also schedules the first poll and the
 * timeout, in the same transaction. The timeout is its own job rather than
 * the poll chain's last step, so a poll chain that dies still ends
 * `unconfirmed`.
 */
export const recordAttempt = internalMutation({
	args: {
		action: doorAction,
		slot: lockSlot,
		personId: v.id("people"),
		lockName: v.string(),
		durationMs: v.number(),
		positionBefore: doorPosition,
		actuation: doorActuation,
		requestedAt: v.number(),
		actuatedAt: v.optional(v.number()),
	},
	handler: async (context, args): Promise<Id<"activityLog">> => {
		const id = await logActivity(
			context,
			doorEntry(DOOR_KIND[args.action], {
				actorId: args.personId,
				personId: args.personId,
				label: args.lockName,
				slot: args.slot,
				outcome: "ok",
				details: {
					type: "door",
					trigger: "app",
					lockNames: [args.lockName],
					durationMs: args.durationMs,
					actuation: args.actuation,
					requestedAt: args.requestedAt,
					...(args.actuatedAt !== undefined && {
						actuatedAt: args.actuatedAt,
					}),
				},
			})
		);
		if (args.actuation === "accepted") {
			const chain: AttemptChain = {
				id,
				action: args.action,
				positionBefore: args.positionBefore,
			};
			await context.scheduler.runAfter(
				CONFIRM_POLL_MS,
				internal.doorActions.pollActuation,
				{ ...chain, slot: args.slot }
			);
			await context.scheduler.runAt(
				args.requestedAt + CONFIRM_WINDOW_MS,
				internal.doorLog.actuationTimeout,
				chain
			);
		}
		return id;
	},
});

/** The door details of an activity row that holds a whole attempt, or null. */
function doorAttemptDetails(row: Doc<"activityLog">) {
	const { details } = row;
	if (
		details.type !== "door" ||
		details.actuation === undefined ||
		details.requestedAt === undefined
	)
		return null;
	return {
		...details,
		actuation: details.actuation,
		requestedAt: details.requestedAt,
	};
}

/**
 * Feeds `event` to the attempt stored on row `id` and stores the phase it
 * moves to. A phase that does not change is not written, so a late poll or
 * the timeout after the attempt ended leaves the row as it is. Null when the
 * row is gone or holds no attempt.
 */
async function advanceAttempt(
	context: MutationCtx,
	chain: AttemptChain,
	event: ActuationEvent
): Promise<{
	phase: ActuationState["phase"];
	requestedAt: number;
	slot: LockSlot;
} | null> {
	// legacy:start door-attempt-chain
	// legacy:replace const id = chain.id;
	// A doorLog id queued before the move names no activity row: nothing to follow.
	const id = context.db.normalizeId("activityLog", chain.id);
	if (id === null) return null;
	// legacy:end door-attempt-chain
	const row = await context.db.get(id);
	if (row === null) return null;
	const details = doorAttemptDetails(row);
	if (details === null || row.slot === undefined) return null;
	const state = attemptState(
		{
			actuation: details.actuation,
			requestedAt: details.requestedAt,
			...(details.actuatedAt !== undefined && {
				actuatedAt: details.actuatedAt,
			}),
		},
		chain.action,
		chain.positionBefore
	);
	const next = transition(state, event);
	const stored = storedAttempt(next);
	if (next.phase !== state.phase && stored)
		await context.db.patch(id, {
			details: {
				...details,
				actuation: stored.actuation,
				...(stored.actuatedAt !== undefined && {
					actuatedAt: stored.actuatedAt,
				}),
			},
		});
	return {
		phase: next.phase,
		requestedAt: details.requestedAt,
		slot: row.slot,
	};
}

/**
 * One poll's reading of the door, fed to its attempt. While the attempt is
 * still `accepted` and the window has room for another poll, schedules the
 * next one; once the row has left `accepted` the chain ends here.
 */
export const applyActuationReading = internalMutation({
	args: { ...attemptChain.fields, position: doorPosition, at: v.number() },
	handler: async (context, args): Promise<null> => {
		const { position, at, ...chain } = args;
		const after = await advanceAttempt(context, chain, {
			type: "POSITION",
			position,
			at,
		});
		if (
			after?.phase === "accepted" &&
			at + CONFIRM_POLL_MS < after.requestedAt + CONFIRM_WINDOW_MS
		)
			await context.scheduler.runAfter(
				CONFIRM_POLL_MS,
				internal.doorActions.pollActuation,
				{ ...chain, slot: after.slot }
			);
		return null;
	},
});

/**
 * The end of an attempt's window: an attempt the door never reacted to
 * becomes `unconfirmed`. Scheduled when the row is written and never
 * cancelled, so it also lands on attempts that already ended, and leaves
 * them alone.
 */
export const actuationTimeout = internalMutation({
	args: attemptChain.fields,
	handler: async (context, args): Promise<null> => {
		await advanceAttempt(context, args, { type: "TIMEOUT" });
		return null;
	},
});

const RECENT_ATTEMPT_ROWS = 100;

type NamedAttempt = AttemptOutcome & { lockName: string };

/** The app attempt an activity row holds, or null for a refusal, a
 *  non-app row or a row without its person. */
function attemptOutcome(row: Doc<"activityLog">): NamedAttempt | null {
	const details = doorAttemptDetails(row);
	if (
		details === null ||
		row.outcome !== "ok" ||
		row.slot === undefined ||
		row.personId === undefined ||
		details.trigger !== "app"
	)
		return null;
	return {
		slot: row.slot,
		actuation: details.actuation,
		personId: row.personId,
		lockName: row.label ?? details.lockNames.at(0) ?? row.slot,
	};
}

async function recentOfKind(
	context: QueryCtx,
	kind: (typeof DOOR_KIND)["unlock" | "lock"]
) {
	return context.db
		.query("activityLog")
		.withIndex("by_kind_and_at", (range) => range.eq("kind", kind))
		.order("desc")
		.take(RECENT_ATTEMPT_ROWS);
}

/**
 * The newest app door attempts, unlocks and locks merged newest first, for
 * the unresponsive-door check in `notify/doorPoll.ts`. The merged rows are cut
 * to the newest `RECENT_ATTEMPT_ROWS` before the attempt filter, so one kind's
 * long tail cannot pair recent rows with old ones. Refusals never reached the
 * door and are left out.
 */
export const recentAttempts = internalQuery({
	args: {},
	handler: async (context): Promise<NamedAttempt[]> => {
		const rows = [
			...(await recentOfKind(context, DOOR_KIND.unlock)),
			...(await recentOfKind(context, DOOR_KIND.lock)),
		]
			.sort((left, right) => right.at - left.at)
			.slice(0, RECENT_ATTEMPT_ROWS);
		return rows.flatMap((row) => attemptOutcome(row) ?? []);
	},
});

// legacy:start old-log-endpoints
export {
	attempt,
	firstPageFloor,
	listBefore,
	listSince,
} from "./legacy/logCompat.ts";
// legacy:end old-log-endpoints
