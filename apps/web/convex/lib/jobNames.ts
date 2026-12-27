/** The board's name for each scheduled job, by the key its log entries carry.
 *  Imports nothing: the web's log reads it too. */
const JOB_LABEL = {
	guestWindows: "Guest access expiry",
	applicants: "Old applicant cleanup",
	notificationHistory: "Old notification cleanup",
	doorLog: "Old door log cleanup",
	wifiOpens: "Old Wi-Fi log cleanup",
	systemLog: "Old system log cleanup",
	chatSuggestions: "Old chat suggestion cleanup",
	emailQuota: "Old email counter cleanup",
	cliApprovals: "Old CLI approval cleanup",
	cliLogins: "Old CLI login cleanup",
	viewCounts: "Old view count cleanup",
	viewSalts: "View count preparation",
	viewSnapshots: "Analytics update",
	perksEnding: "Perk expiry notices",
	perkRequests: "Perk request reminders",
	digest: "Daily email digest",
	eventSlides: "TV event slide check",
	chatSlides: "TV chat slide check",
	lifecycle: "Member status check",
	linkChecks: "Link safety check",
	doorLocks: "Door lock check",
	occupancy: "Occupancy counter check",
	occupancyReset: "Occupancy reset",
	weather: "Weather check",
	chatBotHealth: "Chat bot health check",
	chatBot: "Chat bot run",
} as const;

export type JobName = keyof typeof JOB_LABEL;

/** How a run went, as a value on its own. */
export const JOB_OUTCOME_LABEL = {
	done: "Done",
	failed: "Failed",
	recovered: "Recovered",
} as const;

/** Why a run failed, in the board's words. Never the error's own text, which
 *  can hold personal data: that stays in the Convex logs. */
export const JOB_REASON_LABEL = {
	error: "Unexpected error",
	unreachable: "The service did not answer",
	incomplete: "It did not finish",
} as const;

export type JobReason = keyof typeof JOB_REASON_LABEL;

/** A stored job's name. A job this build does not know reads as its key. */
export function jobLabel(job: string): string {
	return Object.hasOwn(JOB_LABEL, job) ? JOB_LABEL[job as JobName] : job;
}
