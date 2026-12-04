import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

/** `cancel` throws on a job that already ran, so only cancel a pending one. A
 *  job scheduled earlier in THIS transaction is invisible here — the handler's
 *  re-read guard covers that case. */
export async function cancelIfPending(
	context: MutationCtx,
	id: Id<"_scheduled_functions"> | undefined
): Promise<void> {
	if (!id) return;
	const job = await context.db.system.get(id);
	if (job?.state.kind === "pending") await context.scheduler.cancel(id);
}

export async function cancelEventReminders(
	context: MutationCtx,
	event: Doc<"events">
): Promise<void> {
	await cancelIfPending(context, event.reminderJobIds?.startingSoon);
	await cancelIfPending(context, event.reminderJobIds?.endingSoon);
}
