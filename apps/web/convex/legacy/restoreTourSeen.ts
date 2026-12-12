import type { FunctionReference } from "convex/server";

import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { internalMutation } from "../lib/functions.ts";
import {
	MIGRATION_PAGE_SIZE,
	PAGED_MIGRATION_ARGS,
} from "../lib/migrationPaging.ts";

type Onboarding = NonNullable<Doc<"people">["onboarding"]>;

type PassResult = {
	set: number;
	isDone: boolean;
	continueCursor: string;
	dryRun: boolean;
};

type PassArgs = { cursor?: string | null; dryRun?: boolean };

type PassReference = FunctionReference<
	"mutation",
	"internal",
	PassArgs,
	PassResult
>;

/**
 * One page of a pass over every onboarding record: `rewrite` returns the new
 * record, or null when it needs no change. A real run patches and schedules
 * `self` for the next page; a dry run only counts.
 */
async function tourSeenPage(
	context: MutationCtx,
	{ cursor, dryRun }: PassArgs,
	rewrite: (onboarding: Onboarding) => Onboarding | null,
	self: PassReference
): Promise<PassResult> {
	const page = await context.db.query("people").paginate({
		cursor: cursor ?? null,
		numItems: MIGRATION_PAGE_SIZE,
	});
	let set = 0;
	for (const person of page.page) {
		const next = person.onboarding && rewrite(person.onboarding);
		if (!next) continue;
		set++;
		if (dryRun !== true)
			await context.db.patch(person._id, { onboarding: next });
	}
	if (dryRun !== true && !page.isDone)
		await context.scheduler.runAfter(0, self, {
			cursor: page.continueCursor,
		});
	return {
		set,
		isDone: page.isDone,
		continueCursor: page.continueCursor,
		dryRun: dryRun === true,
	};
}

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
	handler: (context, args): Promise<PassResult> =>
		tourSeenPage(
			context,
			args,
			(onboarding) =>
				onboarding.tourSeen === true
					? null
					: { ...onboarding, tourSeen: true },
			internal.legacy.restoreTourSeen.restoreTourSeen
		),
});

/**
 * One-off: unset `onboarding.tourSeen` on every person, so the schema can drop
 * the field. Builds from before #286 then show the retired tour once more.
 * Paged and dry-run as `PAGED_MIGRATION_ARGS` describes:
 *
 *   bunx convex run legacy/restoreTourSeen:clearTourSeen '{"dryRun":true}' --prod
 *   bunx convex run legacy/restoreTourSeen:clearTourSeen --prod
 *   bunx convex run legacy/restoreTourSeen:clearTourSeen '{"dryRun":true}' --prod  # set 0, every page
 */
export const clearTourSeen = internalMutation({
	args: PAGED_MIGRATION_ARGS,
	handler: (context, args): Promise<PassResult> =>
		tourSeenPage(
			context,
			args,
			(onboarding) => {
				if (onboarding.tourSeen === undefined) return null;
				const next = { ...onboarding };
				delete next.tourSeen;
				return next;
			},
			internal.legacy.restoreTourSeen.clearTourSeen
		),
});
