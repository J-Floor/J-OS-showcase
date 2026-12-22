import type { Triggers } from "convex-helpers/server/triggers";

import { internal } from "../_generated/api";
import type { DataModel } from "../_generated/dataModel";

import { cancelEventReminders } from "./eventJobs.ts";
import { isBoardLevel } from "./roles.ts";
import { deleteBlob, deleteIfUnheld } from "./tv/boardUpload.ts";
import { syncDeletedEventTv } from "./tv/eventSync.ts";

/** What follows a write, whichever path made it. A delete (the delete
 *  mutation, an erasure or a merge) runs the delete triggers, and a people
 *  update runs the people trigger that ends CLI sessions on a demotion. Each
 *  trigger only reads the changed doc and schedules bounded jobs, so it stays
 *  cheap inside the writing transaction. The jobs a delete cancels were
 *  scheduled by earlier transactions; a job this transaction scheduled is
 *  invisible here. */
export function registerCascadeTriggers(triggers: Triggers<DataModel>): void {
	triggers.register("events", async (context, change) => {
		if (change.operation !== "delete") return;
		const event = change.oldDoc;
		await cancelEventReminders(context, event);
		await syncDeletedEventTv(context, event);
		if (event.pictureId) await deleteBlob(context, event.pictureId);
		// Attendance is bounded by turnout, which for a popular event can
		// exceed a single transaction's read/write limits — purge it in
		// bounded, self-rescheduling batches instead of one collect+delete.
		await context.scheduler.runAfter(
			0,
			internal.events.purgeEventAttendance,
			{ eventId: change.id }
		);
	});
	// A suggestion that loses its picture, or is deleted, drops the blob unless
	// an event or a slide holds it now (an approved event takes its picture
	// before the row lets go).
	triggers.register("chatSuggestions", async (context, change) => {
		if (change.operation === "insert") return;
		const before = change.oldDoc.pictureId;
		if (before === undefined || before === change.newDoc?.pictureId) return;
		await deleteIfUnheld(context, before);
	});
	// A person who loses board level ends their CLI sessions. Web sessions stay.
	triggers.register("people", async (context, change) => {
		if (
			change.operation !== "update" ||
			!isBoardLevel(change.oldDoc.tier) ||
			isBoardLevel(change.newDoc.tier)
		)
			return;
		await context.scheduler.runAfter(
			0,
			internal.cli.sessions.revokeAllFor,
			{
				personId: change.id,
			}
		);
	});
	triggers.register("perks", async (context, change) => {
		if (change.operation !== "delete") return;
		// The perk is already gone, so it has left listPerks and a request for
		// it is refused. Its requests and every notification that links to it
		// or to them follow in bounded batches.
		await context.scheduler.runAfter(0, internal.perks.purgePerkRequests, {
			perkId: change.id,
		});
		await context.scheduler.runAfter(
			0,
			internal.perks.purgePerkNotifications,
			{ perkId: change.id }
		);
	});
	triggers.register("perkRequests", async (context, change) => {
		if (change.operation !== "delete") return;
		await context.scheduler.runAfter(
			0,
			internal.perks.purgeRequestNotifications,
			{ requestId: change.id }
		);
	});
}
