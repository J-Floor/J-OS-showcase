import type { Id } from "../_generated/dataModel";
import { DAY_MS, DAYS_PER_WEEK } from "../lib/constants.ts";
import { internalMutation } from "../lib/functions.ts";
import type { JobResult } from "../lib/jobRun.ts";
import { activeContactOf, PERK_REQUEST_LIST_CAP } from "../lib/perks.ts";
import { readOnce } from "../lib/readOnce.ts";
import {
	isoToUtcMidnight,
	SITE_TIMEZONE,
	todayIn,
	utcMidnightToIso,
} from "../lib/time.ts";

import { boardIds } from "./audience.ts";
import { notify } from "./notify.ts";
import type { PayloadOf } from "./registry.ts";

const EXPIRY_NOTICE_DAYS = 7;
/** Perks ending on one day are few; a run past this tells the first ones. */
const MAX_PERKS_PER_DAY = 100;
const MAX_PARTNERS_IN_SUMMARY = 3;

export type PendingRequestEntry = {
	requestId: Id<"perkRequests">;
	partner: string;
	requestedAt: number;
	recipientIds: readonly Id<"people">[];
};

type RecipientTally = {
	total: number;
	newCount: number;
	oldCount: number;
	partners: Map<string, number>;
	firstRequestId: Id<"perkRequests">;
};

/** Aggregate pending `requested` entries into one notification payload per recipient. */
export function summarizePendingRequests(
	entries: readonly PendingRequestEntry[],
	now: number
): PayloadOf<"perkRequestsPending">[] {
	const tallies = new Map<Id<"people">, RecipientTally>();
	for (const entry of entries) {
		const isNew = now - entry.requestedAt < DAYS_PER_WEEK * DAY_MS;
		const recipients = new Set(entry.recipientIds);
		for (const recipientId of recipients) {
			const tally = tallies.get(recipientId) ?? {
				total: 0,
				newCount: 0,
				oldCount: 0,
				partners: new Map<string, number>(),
				firstRequestId: entry.requestId,
			};
			tally.total += 1;
			if (isNew) tally.newCount += 1;
			else tally.oldCount += 1;
			tally.partners.set(
				entry.partner,
				(tally.partners.get(entry.partner) ?? 0) + 1
			);
			tallies.set(recipientId, tally);
		}
	}

	const summaries: PayloadOf<"perkRequestsPending">[] = [];
	for (const [recipientId, tally] of tallies) {
		const sortedPartners = [...tally.partners.entries()]
			.map(([partner, count]) => ({ partner, count }))
			.sort(
				(left, right) =>
					right.count - left.count ||
					left.partner.localeCompare(right.partner)
			);
		summaries.push({
			recipientId,
			total: tally.total,
			newCount: tally.newCount,
			oldCount: tally.oldCount,
			partners: sortedPartners.slice(0, MAX_PARTNERS_IN_SUMMARY),
			extraPartners: Math.max(
				0,
				sortedPartners.length - MAX_PARTNERS_IN_SUMMARY
			),
			...(tally.total === 1 && { requestId: tally.firstRequestId }),
		});
	}
	return summaries;
}

/** The site date `days` after today's, `YYYY-MM-DD`. */
function siteDateIn(days: number, now: number): string | undefined {
	const today = isoToUtcMidnight(todayIn(SITE_TIMEZONE, now));
	return today === undefined
		? undefined
		: utcMidnightToIso(today + days * DAY_MS);
}

/**
 * The daily perk reminder (`crons.ts`): every perk whose last valid day is
 * {@link EXPIRY_NOTICE_DAYS} site days away is told to the community. A perk
 * matches that date on one day only, so it is told once per daily run, with
 * no stored state: a same-day rerun sends again, and a missed run sends
 * nothing. A perk with no end date never matches.
 */
export const expiringSoon = internalMutation({
	args: {},
	handler: async (context): Promise<JobResult> => {
		const target = siteDateIn(EXPIRY_NOTICE_DAYS, Date.now());
		if (target === undefined) return { failed: "error" };
		const perks = await context.db
			.query("perks")
			.withIndex("by_validUntil", (range) =>
				range.eq("validUntil", target)
			)
			.take(MAX_PERKS_PER_DAY);
		for (const perk of perks) {
			await notify(context, "perkExpiringSoon", {
				perkId: perk._id,
				perkTitle: perk.title,
				validUntil: target,
			});
		}
		return { count: perks.length };
	},
});

/**
 * Weekly perk-request reminder (`crons.ts`): every `requested` row is routed
 * to its perk's active contact (or all active board/admin members if there is
 * no active contact), and each recipient receives one combined summary with
 * total, new (< 7 days) vs. older (>= 7 days) counts, and partner breakdown.
 */
export const pendingSummary = internalMutation({
	args: {},
	handler: async (context): Promise<JobResult> => {
		const requests = await context.db
			.query("perkRequests")
			.withIndex("by_status", (range) => range.eq("status", "requested"))
			.take(PERK_REQUEST_LIST_CAP);
		if (requests.length === 0) return { count: 0 };

		const now = Date.now();
		const readers = readOnce(context);
		let fallbackBoard: Id<"people">[] | undefined;
		async function boardFallback(): Promise<Id<"people">[]> {
			fallbackBoard ??= await boardIds(context, now);
			return fallbackBoard;
		}

		const entries: PendingRequestEntry[] = [];
		for (const request of requests) {
			const [perk, requester] = await Promise.all([
				readers.perk(request.perkId),
				readers.person(request.personId),
			]);
			if (!perk || !requester) continue;
			const contact = await activeContactOf(readers, perk.contactId, now);
			const recipientIds = contact
				? [contact._id]
				: await boardFallback();
			entries.push({
				requestId: request._id,
				partner: perk.partner,
				requestedAt: request.requestedAt,
				recipientIds,
			});
		}

		const summaries = summarizePendingRequests(entries, now);
		for (const summary of summaries) {
			await notify(context, "perkRequestsPending", summary);
		}
		return { count: summaries.length };
	},
});
