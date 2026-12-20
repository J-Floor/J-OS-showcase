import { invariant } from "@j-os/result";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { logActivity } from "./lib/activity/log.ts";
import { currentDoorPerson } from "./lib/currentPerson.ts";
import type { DoorOverride } from "./lib/derive.ts";
import { canLock, type LockSlot } from "./lib/doorLocks.ts";
import { can, gatedInHandler } from "./lib/functions.ts";
import { storedLockCondition } from "./lib/lockFault.ts";
import { currentActorId } from "./lifecycle.ts";
import { readLockFaults } from "./lockFaults.ts";
import { doorOverride } from "./schema.ts";

/**
 * Board control of the door, independent of the lifecycle: `force_off` closes
 * it for someone otherwise entitled, `force_on` opens it for someone who is not.
 * The override survives promotions and window changes — clearing it is its own
 * board act, and every change is logged with who (the reason stays on the person).
 *
 * This is not a machine event because it changes no tier and no stage. It
 * writes `door`, appends a `door.override` activity row, and asks the reconciler
 * to make the lock agree.
 */
/**
 * Write an override, log it, and ask the lock to agree.
 *
 * Shared so that setting the door as part of another decision — approving
 * someone as a guest with access withheld — leaves exactly the same trail as
 * setting it from the sheet. Two code paths writing `door` two different ways
 * is how an audit log starts lying.
 *
 * Caller must have checked authorisation; this does not.
 */
export async function applyDoorOverride(
	context: MutationCtx,
	personId: Id<"people">,
	override: DoorOverride,
	reason?: string
): Promise<void> {
	const person = await context.db.get(personId);
	invariant(person, "Person not found");
	const actorId = await currentActorId(context);
	const now = Date.now();

	// Keep the stored provider account id: it is how `revokeUnlessBreakGlass` finds
	// a break-glass key whose provider-side email no longer matches.
	await context.db.patch(personId, {
		door: {
			override,
			...(reason !== undefined && { reason }),
			...(actorId !== undefined && { byId: actorId }),
			at: now,
			...(person.door?.doorUserId !== undefined && {
				doorUserId: person.door.doorUserId,
			}),
		},
	});
	// The reason is free text typed by a board member: it stays on the person
	// row and never reaches the log, so only the state goes here.
	await logActivity(context, {
		kind: "door.override",
		personId,
		...(actorId === undefined ? { system: true as const } : { actorId }),
		details: { type: "doorOverride", state: override },
	});
	await context.scheduler.runAfter(
		0,
		internal.doorRevoke.revokeUnlessBreakGlass,
		{
			personId,
			trigger: "override",
		}
	);
}

export const setOverride = can("manage")
	.the("Members")
	.asMutation({
		args: {
			personId: v.id("people"),
			override: doorOverride,
			reason: v.optional(v.string()),
		},
		handler: async (context, { personId, override, reason }) => {
			await applyDoorOverride(context, personId, override, reason);
			return null;
		},
	});

/**
 * Who to contact for the key box code when a lock is offline: the
 * `DOOR_CONTACTS` env var, shown as is. Served only to people whose door
 * opens for them right now. Null when unset or blank.
 */
export const doorContacts = gatedInHandler.asQuery({
	args: {},
	handler: async (context): Promise<string | null> => {
		if (!(await currentDoorPerson(context))) return null;
		const contacts = process.env.DOOR_CONTACTS?.trim();
		if (!contacts) return null;
		return contacts;
	},
});

/**
 * The doors to warn about on the Doors card, under the same rule as
 * `doorContacts`: only to people whose door opens for them right now, and
 * empty for everyone else. A door is listed when its lock does not respond to
 * the app's commands, or when it is offline and shows no position, so it has
 * no banner (the street door). It carries slots only, never a lock id, a name
 * or a battery. A lock without a slot is left out, as the card has no door to
 * show it on.
 */
export const notRespondingDoors = gatedInHandler.asQuery({
	args: {},
	handler: async (context): Promise<LockSlot[]> => {
		if (!(await currentDoorPerson(context))) return [];
		const rows = await readLockFaults(context);
		return rows.flatMap((row) => {
			if (row.slot === undefined) return [];
			const condition = storedLockCondition(row);
			const isWarned =
				condition === "notResponding" ||
				(condition === "offline" && !canLock(row.slot));
			return isWarned ? [row.slot] : [];
		});
	},
});
