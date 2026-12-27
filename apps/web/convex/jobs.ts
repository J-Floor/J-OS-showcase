import type { DefaultFunctionArgs, FunctionReference } from "convex/server";
import { v } from "convex/values";
import { ResultAsync } from "neverthrow";

import { internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import { internalAction, internalMutation } from "./lib/functions.ts";
import type { JobName } from "./lib/jobNames.ts";
import { type JobResult, logJobRun } from "./lib/jobRun.ts";
import { jobReason } from "./schema.ts";

type JobReference<Kind extends "mutation" | "action"> = FunctionReference<
	Kind,
	"internal",
	DefaultFunctionArgs,
	JobResult
>;
type JobFunction =
	| { mutation: JobReference<"mutation"> }
	| { action: JobReference<"action"> };

/** A job a cron starts. The chat bot runs on its own server and reports in. */
export type CronJobName = Exclude<JobName, "chatBot">;

/** The function behind each scheduled job. */
export const JOB_FUNCTIONS: Record<CronJobName, JobFunction> = {
	guestWindows: { mutation: internal.lifecycle.sweepExpiredWindows },
	applicants: { mutation: internal.purge.purgeUnverified },
	notificationHistory: { mutation: internal.notify.inbox.purgeExpired },
	doorLog: { mutation: internal.accessLogRetention.purgeDoorLog },
	wifiOpens: { mutation: internal.accessLogRetention.purgeWifiEvents },
	systemLog: { mutation: internal.accessLogRetention.purgeSystemEvents },
	chatSuggestions: { mutation: internal.chatIngest.purgeExpired },
	emailQuota: { mutation: internal.emailQuota.purgeOld },
	cliApprovals: { mutation: internal.cli.approvals.purgeExpired },
	cliLogins: { mutation: internal.cli.loginInternal.purgeEndedSessions },
	viewCounts: { mutation: internal.appViews.purgeExpired },
	viewSalts: { action: internal.appViews.prepareSalts },
	viewSnapshots: { action: internal.appViews.rebuildSnapshots },
	perksEnding: { mutation: internal.notify.perkReminders.expiringSoon },
	perkRequests: { mutation: internal.notify.perkReminders.pendingSummary },
	digest: { action: internal.notify.digest.send },
	eventSlides: { mutation: internal.tvEvents.reconcileEventSlides },
	chatSlides: { mutation: internal.tvChat.reconcileChatSlides },
	lifecycle: { action: internal.invariants.check },
	linkChecks: { action: internal.linkSafety.recheckStale },
	doorLocks: { action: internal.notify.doorPoll.poll },
	occupancy: { action: internal.occupancy.poll },
	occupancyReset: { mutation: internal.occupancy.resetDay },
	weather: { action: internal.weather.poll },
	chatBotHealth: { action: internal.chatIngest.checkHeartbeat },
};

const cronJobName = v.union(
	...(Object.keys(JOB_FUNCTIONS) as CronJobName[]).map((job) =>
		v.literal(job)
	)
);

/** The entry of one finished run, in a transaction of its own: a job that
 *  failed has rolled back everything it wrote. */
export const record = internalMutation({
	args: {
		job: cronJobName,
		failed: v.optional(jobReason),
		count: v.optional(v.number()),
	},
	handler: async (context, run): Promise<null> => {
		await logJobRun(context, run);
		return null;
	},
});

async function callJob(
	context: ActionCtx,
	job: CronJobName,
	batch: Record<string, string>
): Promise<JobResult> {
	const target = JOB_FUNCTIONS[job];
	return "mutation" in target
		? context.runMutation(target.mutation, batch)
		: context.runAction(target.action, batch);
}

/** The total over batches; absent while no batch has counted anything. */
function totalOf(
	soFar: number | undefined,
	count: number | undefined
): number | undefined {
	return soFar === undefined && count === undefined
		? undefined
		: (soFar ?? 0) + (count ?? 0);
}

/**
 * Runs one scheduled job and logs the run. One batch per call: a job with work
 * left schedules the next one with the total so far, so the whole run writes
 * one entry. An error is logged, then thrown again, so the Convex logs show it.
 */
export const run = internalAction({
	args: {
		job: cronJobName,
		batch: v.optional(v.record(v.string(), v.string())),
		soFar: v.optional(v.number()),
	},
	handler: async (context, { job, batch = {}, soFar }): Promise<null> => {
		const result = await ResultAsync.fromPromise(
			callJob(context, job, batch),
			(error) => error
		);
		if (result.isErr()) {
			await context.runMutation(internal.jobs.record, {
				job,
				failed: "error",
			});
			// oxlint-disable-next-line no-throw -- the job's own error goes on, so the Convex logs show the run as failed
			throw result.error;
		}
		const { next, failed, skipped } = result.value;
		if (skipped) return null;
		const count = totalOf(soFar, result.value.count);
		if (next !== undefined) {
			await context.scheduler.runAfter(0, internal.jobs.run, {
				job,
				batch: next,
				...(count !== undefined && { soFar: count }),
			});
			return null;
		}
		await context.runMutation(internal.jobs.record, {
			job,
			...(count !== undefined && { count }),
			...(failed !== undefined && { failed }),
		});
		return null;
	},
});
