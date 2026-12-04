import type { Triggers } from "convex-helpers/server/triggers";

import { internal } from "../_generated/api";
import type { DataModel } from "../_generated/dataModel";

import { cancelEventReminders } from "./eventJobs.ts";
import { deleteBlob } from "./tv/boardUpload.ts";
import { syncDeletedEventTv } from "./tv/eventSync.ts";

/** What follows a delete, whichever path made it: the delete mutation, an
 *  erasure or a merge. Each trigger only reads the deleted doc and schedules
 *  bounded purge jobs, so it stays cheap inside the deleting transaction.
 *  The jobs it cancels were scheduled by earlier transactions; a job this
 *  transaction scheduled is invisible here. */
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
