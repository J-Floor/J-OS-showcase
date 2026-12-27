import { getFunctionName } from "convex/server";
import { describe, expect, it } from "vitest";

import { internal } from "./_generated/api";
import crons from "./crons.ts";
import { type CronJobName, JOB_FUNCTIONS } from "./jobs.ts";
import { FREQUENT_JOBS } from "./lib/jobRun.ts";

const jobRunner = getFunctionName(internal.jobs.run);

/** The job a cron names, when it starts the runner. */
function jobOf(cron: (typeof crons.crons)[string]): CronJobName | undefined {
	const [args] = cron.args as [{ job: CronJobName }];
	return cron.name === jobRunner ? args.job : undefined;
}

/** The function a cron ends up calling, through the runner. */
function targetOf(cron: (typeof crons.crons)[string]): string | undefined {
	const job = jobOf(cron);
	if (job === undefined) return undefined;
	const target = JOB_FUNCTIONS[job];
	return getFunctionName(
		"mutation" in target ? target.mutation : target.action
	);
}

describe("crons", () => {
	it("runs every job in the registry once, all through the runner that logs them", () => {
		const jobs = Object.values(crons.crons).map((cron) => jobOf(cron));
		expect(new Set(jobs)).toEqual(new Set(Object.keys(JOB_FUNCTIONS)));
		expect(jobs).toHaveLength(Object.keys(JOB_FUNCTIONS).length);
	});

	it("logs only the changes of exactly the jobs that run more than once a day", () => {
		const frequent = Object.values(crons.crons)
			.filter(({ schedule }) =>
				["interval", "hourly"].includes(schedule.type)
			)
			.map((cron) => jobOf(cron));
		expect(new Set(frequent)).toEqual(FREQUENT_JOBS);
	});

	it("registers the guest-window sweep at 01:15 UTC", () => {
		const job = crons.crons["expire guest windows missed by the scheduler"];
		expect(job).toBeDefined();
		expect(job.schedule).toEqual({
			type: "daily",
			hourUTC: 1,
			minuteUTC: 15,
		});
		expect(targetOf(job)).toBe(
			getFunctionName(internal.lifecycle.sweepExpiredWindows)
		);
	});

	it("registers the unverified-prospect purge at 01:30 UTC", () => {
		const job = crons.crons["purge unverified prospects"];
		expect(job).toBeDefined();
		expect(job.schedule).toEqual({
			type: "daily",
			hourUTC: 1,
			minuteUTC: 30,
		});
		expect(targetOf(job)).toBe(
			getFunctionName(internal.purge.purgeUnverified)
		);
	});

	it("registers the notification history purge at 01:45 UTC", () => {
		const job =
			crons.crons["purge notification history older than 90 days"];
		expect(job).toBeDefined();
		expect(job.schedule).toEqual({
			type: "daily",
			hourUTC: 1,
			minuteUTC: 45,
		});
		expect(targetOf(job)).toBe(
			getFunctionName(internal.notify.inbox.purgeExpired)
		);
	});

	it("registers the lifecycle invariant check at 02:00 UTC", () => {
		const job = crons.crons["check lifecycle invariants"];
		expect(job).toBeDefined();
		expect(job.schedule).toEqual({
			type: "daily",
			hourUTC: 2,
			minuteUTC: 0,
		});
		expect(targetOf(job)).toBe(getFunctionName(internal.invariants.check));
	});

	it("registers the perk expiry reminder at 08:00 UTC", () => {
		const job =
			crons.crons["tell the community about perks ending in a week"];
		expect(job).toBeDefined();
		expect(job.schedule).toEqual({
			type: "daily",
			hourUTC: 8,
			minuteUTC: 0,
		});
		expect(targetOf(job)).toBe(
			getFunctionName(internal.notify.perkReminders.expiringSoon)
		);
	});

	it("registers the weekly pending perk request reminder on Mondays at 08:00 UTC", () => {
		const job = crons.crons["remind contacts about pending perk requests"];
		expect(job).toBeDefined();
		expect(job.schedule).toEqual({
			type: "cron",
			cron: "0 8 * * 1",
		});
		expect(targetOf(job)).toBe(
			getFunctionName(internal.notify.perkReminders.pendingSummary)
		);
	});

	it("registers the daily notification digest at 08:15 UTC", () => {
		const job = crons.crons["send the daily notification digest"];
		expect(job).toBeDefined();
		expect(job.schedule).toEqual({
			type: "daily",
			hourUTC: 8,
			minuteUTC: 15,
		});
		expect(targetOf(job)).toBe(
			getFunctionName(internal.notify.digest.send)
		);
	});

	it.each([
		["purge view hits and old view counts", 50, "purgeExpired"],
		["prepare view salts", 50, "prepareSalts"],
		["rebuild view snapshots", 55, "rebuildSnapshots"],
	] as const)("registers %s at 02:%i UTC", (name, minuteUTC, jobName) => {
		const job = crons.crons[name];
		expect(job).toBeDefined();
		expect(job.schedule).toEqual({ type: "daily", hourUTC: 2, minuteUTC });
		expect(targetOf(job)).toBe(getFunctionName(internal.appViews[jobName]));
	});

	it("registers the expired chat suggestion purge at 02:40 UTC", () => {
		const job = crons.crons["purge expired chat suggestions"];
		expect(job).toBeDefined();
		expect(job.schedule).toEqual({
			type: "daily",
			hourUTC: 2,
			minuteUTC: 40,
		});
		expect(targetOf(job)).toBe(
			getFunctionName(internal.chatIngest.purgeExpired)
		);
	});

	it("registers the chat bot heartbeat check at minute 20 every hour", () => {
		const job = crons.crons["check the chat bot heartbeat"];
		expect(job).toBeDefined();
		expect(job.schedule).toEqual({ type: "hourly", minuteUTC: 20 });
		expect(targetOf(job)).toBe(
			getFunctionName(internal.chatIngest.checkHeartbeat)
		);
	});

	it("rechecks link verdicts on Mondays at 02:15 UTC", () => {
		const job = crons.crons["recheck link verdicts"];
		expect(job).toBeDefined();
		expect(job.schedule).toEqual({
			type: "cron",
			cron: "15 2 * * 1",
		});
		expect(targetOf(job)).toBe(
			getFunctionName(internal.linkSafety.recheckStale)
		);
	});

	it("reconciles the chat slides on the TV at 03:05 UTC, after the event reconcile", () => {
		const job = crons.crons["reconcile chat slides on the TV"];
		expect(job).toBeDefined();
		expect(job.schedule).toEqual({
			type: "daily",
			hourUTC: 3,
			minuteUTC: 5,
		});
		expect(targetOf(job)).toBe(
			getFunctionName(internal.tvChat.reconcileChatSlides)
		);
	});

	it("purges access logs older than 12 months nightly", () => {
		const doorLog = crons.crons["purge door log older than 12 months"];
		expect(doorLog.schedule).toEqual({
			type: "daily",
			hourUTC: 2,
			minuteUTC: 15,
		});
		expect(targetOf(doorLog)).toBe(
			getFunctionName(internal.accessLogRetention.purgeDoorLog)
		);
		const wifi =
			crons.crons["purge Wi-Fi open events older than 12 months"];
		expect(wifi.schedule).toEqual({
			type: "daily",
			hourUTC: 2,
			minuteUTC: 30,
		});
		expect(targetOf(wifi)).toBe(
			getFunctionName(internal.accessLogRetention.purgeWifiEvents)
		);
	});

	it("purges expired CLI approval requests at 02:35 UTC", () => {
		const job = crons.crons["purge expired CLI approval requests"];
		expect(job).toBeDefined();
		expect(job.schedule).toEqual({
			type: "daily",
			hourUTC: 2,
			minuteUTC: 35,
		});
		expect(targetOf(job)).toBe(
			getFunctionName(internal.cli.approvals.purgeExpired)
		);
	});

	it("purges CLI login rows whose session has ended at 02:25 UTC", () => {
		const job = crons.crons["purge CLI login rows whose session has ended"];
		expect(job).toBeDefined();
		expect(job.schedule).toEqual({
			type: "daily",
			hourUTC: 2,
			minuteUTC: 25,
		});
		expect(targetOf(job)).toBe(
			getFunctionName(internal.cli.loginInternal.purgeEndedSessions)
		);
	});

	it("purges old email quota counters at 02:45 UTC", () => {
		const job = crons.crons["purge old email quota counters"];
		expect(job.schedule).toEqual({
			type: "daily",
			hourUTC: 2,
			minuteUTC: 45,
		});
		expect(targetOf(job)).toBe(
			getFunctionName(internal.emailQuota.purgeOld)
		);
	});

	it("polls door lock status every 10 minutes", () => {
		const job = crons.crons["poll door lock status"];
		expect(job).toBeDefined();
		expect(job.schedule).toEqual({ type: "interval", minutes: 10 });
		expect(targetOf(job)).toBe(
			getFunctionName(internal.notify.doorPoll.poll)
		);
	});

	it("polls the occupancy counter every 5 minutes", () => {
		const job = crons.crons["poll occupancy counter"];
		expect(job).toBeDefined();
		expect(job.schedule).toEqual({ type: "interval", minutes: 5 });
		expect(targetOf(job)).toBe(getFunctionName(internal.occupancy.poll));
	});

	it("checks for the occupancy day boundary every hour, on the hour", () => {
		const job = crons.crons["reset occupancy for the new day"];
		expect(job).toBeDefined();
		expect(job.schedule).toEqual({ type: "hourly", minuteUTC: 0 });
		expect(targetOf(job)).toBe(
			getFunctionName(internal.occupancy.resetDay)
		);
	});

	it("reconciles the event slides on the TV at 03:00 UTC", () => {
		const job = crons.crons["reconcile event slides on the TV"];
		expect(job).toBeDefined();
		expect(job.schedule).toEqual({
			type: "daily",
			hourUTC: 3,
			minuteUTC: 0,
		});
		expect(targetOf(job)).toBe(
			getFunctionName(internal.tvEvents.reconcileEventSlides)
		);
	});

	it("registers the system log purge at 02:35 UTC", () => {
		const job = crons.crons["purge system log entries older than 90 days"];
		expect(job).toBeDefined();
		expect(job.schedule).toEqual({
			type: "daily",
			hourUTC: 2,
			minuteUTC: 35,
		});
		expect(targetOf(job)).toBe(
			getFunctionName(internal.accessLogRetention.purgeSystemEvents)
		);
	});

	it("polls the Zurich weather every 15 minutes", () => {
		const job = crons.crons["poll weather"];
		expect(job).toBeDefined();
		expect(job.schedule).toEqual({ type: "interval", minutes: 15 });
		expect(targetOf(job)).toBe(getFunctionName(internal.weather.poll));
	});
});
