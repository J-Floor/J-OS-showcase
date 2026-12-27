import type { MutationCtx } from "../_generated/server";
import { claimAlert, jobAlertKey } from "../opsAlerts.ts";

import { logActivity } from "./activity/log.ts";
import type { JobName, JobReason } from "./jobNames.ts";

/** What a job's function returns: how many things it handled, when it counts
 *  any; `next`, the arguments of its next batch, when work is left; and
 *  `failed`, for a failure it handled itself. */
export type JobResult = {
	count?: number;
	next?: Record<string, string>;
	failed?: JobReason;
	/** Nothing ran, because this deployment has no such service. Not logged. */
	skipped?: true;
};

/** Jobs that run many times a day. They log when they start failing and when
 *  they work again, not every run. */
export const FREQUENT_JOBS: ReadonlySet<JobName> = new Set([
	"doorLocks",
	"occupancy",
	"occupancyReset",
	"weather",
	"chatBotHealth",
]);

type JobRun = {
	job: JobName;
	/** Absent for a run that worked. */
	failed?: JobReason | undefined;
	count?: number | undefined;
};

/** What a run's entry says, or null for a frequent job with no news. */
async function outcomeOf(
	context: MutationCtx,
	{ job, failed }: JobRun
): Promise<"done" | "failed" | "recovered" | null> {
	const outcome = failed === undefined ? "done" : "failed";
	if (!FREQUENT_JOBS.has(job)) return outcome;
	const news = await claimAlert(context, {
		key: jobAlertKey(job),
		fingerprint: failed === undefined ? "" : "failed",
	});
	if (news === "resolved") return "recovered";
	return news === "changed" ? outcome : null;
}

/** Writes the log entry of one finished run. */
export async function logJobRun(
	context: MutationCtx,
	run: JobRun
): Promise<void> {
	const outcome = await outcomeOf(context, run);
	if (outcome === null) return;
	await logActivity(context, {
		kind: "system.job_run",
		system: true,
		details: {
			type: "job",
			job: run.job,
			outcome,
			...(run.failed !== undefined && { reason: run.failed }),
			...(outcome === "done" &&
				run.count !== undefined && { count: run.count }),
		},
	});
}
