/** Compat code kept for app builds that loaded before a deploy. Each item
 *  says where it lives and when it goes. `registry.test.ts` fails CI once an
 *  item's date has passed: then check its log line in prod and delete it. */
export type LegacyItem = {
	name: string;
	what: string;
	where: string[];
	exit: { after?: string; logLine?: string; check: string };
};

export const LEGACY: LegacyItem[] = [
	{
		name: "door attempt chain doorLog ids",
		what: "attemptChain.id also accepts a doorLog id, so poll and timeout jobs queued before the deploy run and do nothing.",
		where: ["apps/web/convex/doorLog.ts"],
		exit: { after: "2026-12-13", check: "Narrow attemptChain.id to v.id(\"activityLog\") and delete the doorLog branch (normalizeId) in advanceAttempt." },
	},
	{
		name: "tourSeen",
		what: "The retired onboarding.tourSeen field, still set because builds from before #286 run the tour while it is missing.",
		where: [
			"apps/web/convex/schema.ts",
			"apps/web/convex/legacy/restoreTourSeen.ts",
		],
		exit: {
			check: "No setTourSeen calls in prod logs, then drop the field (clear it first).",
		},
	},
	{
		name: "old log endpoints",
		what: "personEvents.listForPerson, perkRequests.perkRequestHistory, doorLog.firstPageFloor/listSince/listBefore/attempt for builds from before the activity log.",
		where: ["apps/web/convex/legacy/logCompat.ts", "apps/web/convex/personEvents.ts", "apps/web/convex/doorLog.ts", "apps/web/convex/perkRequests.ts"],
		exit: {
			after: "2026-12-26",
			logLine: "legacy endpoint called:",
			check: "No such line in prod logs for 7 days; then delete these, and the personEvents and doorLog tables (empty after migrateLogs).",
		},
	},
];

export function expired(items: LegacyItem[], today: string): LegacyItem[] {
	return items.filter(
		(item) => item.exit.after !== undefined && item.exit.after < today
	);
}
