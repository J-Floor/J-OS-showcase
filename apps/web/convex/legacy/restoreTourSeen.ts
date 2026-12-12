import { internal } from "../_generated/api";
import { internalMutation } from "../lib/functions.ts";
import {
	MIGRATION_PAGE_SIZE,
	PAGED_MIGRATION_ARGS,
} from "../lib/migrationPaging.ts";

/**
 * One-off: set `onboarding.tourSeen` on every onboarding record. App builds
 * cached from before the Welcome Tour's removal still run the tour whenever
 * the flag is missing, and can no longer save it. Setting it stops them; the
 * current app ignores it. Re-running sets nothing.
 * Paged and dry-run as `PAGED_MIGRATION_ARGS` describes:
 *
 *   bunx convex run legacy/restoreTourSeen:restoreTourSeen '{"dryRun":true}' --prod
 *   bunx convex run legacy/restoreTourSeen:restoreTourSeen --prod
 *   bunx convex run legacy/restoreTourSeen:restoreTourSeen '{"dryRun":true}' --prod  # set 0, every page
 */
export const restoreTourSeen = internalMutation({
	args: PAGED_MIGRATION_ARGS,
	handler: async (context, { cursor, dryRun }) => {
		const page = await context.db.query("people").paginate({
			cursor: cursor ?? null,
			numItems: MIGRATION_PAGE_SIZE,
		});
		let set = 0;
		for (const person of page.page) {
			if (!person.onboarding || person.onboarding.tourSeen === true)
				continue;
			set++;
			if (dryRun !== true)
				await context.db.patch(person._id, {
					onboarding: { ...person.onboarding, tourSeen: true },
				});
		}
		if (dryRun !== true && !page.isDone) {
			await context.scheduler.runAfter(
				0,
				internal.legacy.restoreTourSeen.restoreTourSeen,
				{ cursor: page.continueCursor }
			);
		}
		return {
			set,
			isDone: page.isDone,
			continueCursor: page.continueCursor,
			dryRun: dryRun === true,
		};
	},
});
