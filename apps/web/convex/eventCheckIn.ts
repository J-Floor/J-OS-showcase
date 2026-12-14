import { v } from "convex/values";

import { internal } from "./_generated/api";
import { entityKey } from "./lib/activity/entry.ts";
import { logActivity } from "./lib/activity/log.ts";
import { eventLive, insertAttendanceOnce } from "./lib/attendance.ts";
import { redeemToken, type ConfirmStatus } from "./lib/confirmToken.ts";
import { can, internalMutation, publicEndpoint } from "./lib/functions.ts";
import { getOrRefuse, refuse } from "./lib/result.ts";
import type { Wifi } from "./lib/wifi.ts";

type InviteConfirmStatus = Exclude<ConfirmStatus, "already">;

/**
 * Public: a logged-in, entitled member checking themselves into an event —
 * e.g. from the /visitor page when the caller is already a signed-in member
 * rather than an anonymous visitor. Staff are not in the community, so they
 * cannot check in. Resolves the CURRENT authenticated person
 * from their auth identity (never a client-supplied personId), so nobody can
 * check another person in.
 *
 * Unlike the confirm-link flows (which answer "ended" for a deleted event),
 * the caller here is picking a live event right now, so a deleted or
 * nonexistent `eventId` is a real error. Dedup still comes from `insertAttendanceOnce`.
 */
export const checkInToEvent = can("view")
	.the("Events")
	.viaCli({
		command: "events.check-in",
		entity: "event",
		done: "checked in",
		action: "check in",
		target: "eventId",
		describe:
			"Check the caller in to a live event as their own attendance.",
		whenToUse:
			"Use when the caller (the signed-in board member) is at a live event now and wants their own attendance recorded. It cannot check anyone else in: a member who says by message that they are at an event checks in from their own app. To see who came, use events list-attendees.",
		approval: [],
	})
	.asMutation({
		args: { eventId: v.id("events") },
		handler: async (context, { eventId }): Promise<{ ok: boolean }> => {
			const event = await getOrRefuse(context.db, eventId, {
				type: "EventNotFound",
			});
			// Hard stop, no grace.
			if (!eventLive(event, Date.now()))
				return refuse({ type: "EventEnded" });
			// Logged only when a new attendance row lands: a repeat check-in changes nothing.
			const wasAdded = await insertAttendanceOnce(
				context,
				context.viewer._id,
				eventId
			);
			if (wasAdded)
				await logActivity(context, {
					kind: "event.checked_in",
					actorId: context.viewer._id,
					personId: context.viewer._id,
					entity: entityKey("events", eventId),
					label: event.name,
					details: { type: "none" },
				});
			return { ok: true };
		},
	});

/**
 * A non-visitor's event-invite confirm, redeemed atomically in one mutation
 * keyed by the invite TOKEN. Records attendance (deduped — see
 * `insertAttendanceOnce`) and leaves the consumed token so a repeat click is
 * refused. Unlike the visitor confirm this never touches the `people` row —
 * the person's tier/stage are owned by their own lifecycle, not by event
 * check-in.
 *
 * Redeem + write in one mutation closes the races the old read-then-consume
 * action left open, and a missing or former person is refused: a purged
 * person must not get attendance, and a kicked one must not get Wi-Fi back.
 */
export const confirmEventInviteByToken = internalMutation({
	args: { token: v.string() },
	handler: async (
		context,
		{ token }
	): Promise<{ status: InviteConfirmStatus }> => {
		const redeemed = await redeemToken(context, token, "eventInvite");
		if (redeemed.status === "invalid" || redeemed.status === "already")
			return { status: "invalid" };
		if (redeemed.status === "expired") return { status: "expired" };
		// Hard stop, no grace: the invite's event has ended or was deleted.
		const event = redeemed.row.eventId
			? await context.db.get(redeemed.row.eventId)
			: null;
		if (!eventLive(event, Date.now())) return { status: "ended" };
		const person = await context.db.get(redeemed.row.personId);
		if (person === null || person.tier === "former")
			return { status: "invalid" };
		// The person confirms their own invite, so they are the actor.
		const wasAdded = await insertAttendanceOnce(
			context,
			person._id,
			event._id
		);
		if (wasAdded)
			await logActivity(context, {
				kind: "event.checked_in",
				actorId: person._id,
				personId: person._id,
				entity: entityKey("events", event._id),
				label: event.name,
				details: { type: "none" },
			});
		return { status: "verified" };
	},
});

export const confirmEventInvite = publicEndpoint.asAction({
	args: { token: v.string() },
	handler: async (
		context,
		{ token }
	): Promise<{
		status: InviteConfirmStatus;
		wifi?: Wifi;
	}> => {
		const result = await context.runMutation(
			internal.eventCheckIn.confirmEventInviteByToken,
			{ token }
		);
		return result.status === "verified"
			? {
					...result,
					wifi: await context.runQuery(internal.wifi.read, {}),
				}
			: result;
	},
});
