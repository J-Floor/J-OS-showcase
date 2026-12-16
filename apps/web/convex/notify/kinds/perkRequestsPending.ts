import { v } from "convex/values";

import { perkRequestsUrl, perkRequestUrl } from "../../emails/urls.ts";
import { entitledIds } from "../audience.ts";
import { defineKind } from "../types.ts";

const partnerCount = v.object({
	partner: v.string(),
	count: v.number(),
});

const payload = v.object({
	recipientId: v.id("people"),
	total: v.number(),
	newCount: v.number(),
	oldCount: v.number(),
	partners: v.array(partnerCount),
	extraPartners: v.number(),
	requestId: v.optional(v.id("perkRequests")),
});

function formatPartners(
	partners: readonly { partner: string; count: number }[],
	extraPartners: number
): string {
	const items = partners.map(
		({ partner, count }) => `${partner} (${String(count)})`
	);
	if (extraPartners > 0) items.push(`+${String(extraPartners)} more`);
	return items.join(", ");
}

/** Weekly summary for a board/admin member of `requested` perk requests routed to them. */
export const perkRequestsPending = defineKind({
	category: "perks",
	delivery: "digest",
	payload,
	requestId: ({ requestId }) => requestId,
	audience: (context, { recipientId }) => entitledIds(context, [recipientId]),
	push: ({
		recipientId,
		total,
		newCount,
		oldCount,
		partners,
		extraPartners,
		requestId,
	}) => ({
		title: `${String(total)} pending perk request${total === 1 ? "" : "s"}`,
		body: `${String(newCount)} new, ${String(oldCount)} older · ${formatPartners(partners, extraPartners)}`,
		url: requestId ? perkRequestUrl(requestId) : perkRequestsUrl(),
		tag: `perk-requests-pending-${recipientId}`,
	}),
});
