import { UNTRACKED_ONLY } from "../lib/builds.ts";

/** When a legacy item may go: `builds` once no app build older than `before`
 *  is left; `date` once the day after `after` has started. */
export type LegacyExit =
	| { kind: "builds"; before: string }
	| { kind: "date"; after: string };

export type LegacyItem = {
	/** Kebab-case; the marker name in `// legacy:start <name>`. */
	name: string;
	what: string;
	/** The day the deploy that made this code legacy went out. */
	since: string;
	exit: LegacyExit;
	/** Whole files deleted with the item, relative to the repo root. */
	files: string[];
	/** A manual data step to run in prod before merging the retire PR. */
	dataStep?: string;
};

export const LEGACY: LegacyItem[] = [
	{
		name: "tour-seen",
		what: "The retired onboarding.tourSeen field, still set because builds from before #286 run the tour while it is missing.",
		since: "2026-11-14",
		exit: { kind: "builds", before: UNTRACKED_ONLY },
		files: [
			"apps/web/convex/legacy/restoreTourSeen.ts",
			"apps/web/convex/legacy/restoreTourSeen.test.ts",
			"apps/web/convex/legacy/clearTourSeen.test.ts",
		],
		dataStep:
			"Before merging, run in prod, in order: `bunx convex run legacy/restoreTourSeen:clearTourSeen '{\"dryRun\":true}' --prod`, then `bunx convex run legacy/restoreTourSeen:clearTourSeen --prod`, then the dry run again. The real run schedules the later pages, so wait for them to finish before the last dry run. Its `set` must be 0 on every page: pass `continueCursor` back as `cursor` until `isDone`. Builds from before #286 then show the retired tour once more.",
	},
	{
		name: "board-contacts-name-pair",
		what: "people.listBoardContacts returns firstName and lastName beside name, for builds from before the directory read name: the member's board contacts names showed blank on those builds.",
		since: "2026-12-13",
		exit: { kind: "builds", before: UNTRACKED_ONLY },
		files: [],
	},
	{
		name: "old-log-endpoints",
		what: "personEvents.listForPerson, perkRequests.perkRequestHistory, doorLog.firstPageFloor/listSince/listBefore/attempt for builds from before the activity log.",
		since: "2026-12-12",
		exit: { kind: "builds", before: UNTRACKED_ONLY },
		files: [
			"apps/web/convex/legacy/logCompat.ts",
			"apps/web/convex/legacy/logCompat.test.ts",
			"apps/web/convex/personEvents.ts",
		],
	},
	{
		name: "retired-door-alerts",
		what: "The one-off that deletes the opsAlerts rows of the two door alert keys that covered every lock at once.",
		since: "2026-12-19",
		exit: { kind: "date", after: "2027-01-19" },
		files: [
			"apps/web/convex/legacy/retiredDoorAlerts.ts",
			"apps/web/convex/legacy/retiredDoorAlerts.test.ts",
		],
		dataStep:
			"Before merging, run in prod, in order: `bunx convex run legacy/retiredDoorAlerts:clear '{\"dryRun\":true}' --prod`, then `bunx convex run legacy/retiredDoorAlerts:clear --prod`, then the dry run again. Its `deleted` must be empty.",
	},
];
