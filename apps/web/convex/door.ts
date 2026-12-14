import { invariant } from "@j-os/result";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { logActivity } from "./lib/activity/log.ts";
import { personForCurrentUser } from "./lib/currentPerson.ts";
import { doorOpensFor, type DoorOverride } from "./lib/derive.ts";
import { can, gatedInHandler } from "./lib/functions.ts";
import { currentActorId } from "./lifecycle.ts";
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
		const person = await personForCurrentUser(context);
		if (!person || !doorOpensFor(person, Date.now())) return null;
		const contacts = process.env.DOOR_CONTACTS?.trim();
		if (!contacts) return null;
		return contacts;
	},
});
