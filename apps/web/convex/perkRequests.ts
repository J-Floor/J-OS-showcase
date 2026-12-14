import { asyncMap } from "convex-helpers";
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { entityKey } from "./lib/activity/entry.ts";
import { logActivity } from "./lib/activity/log.ts";
import { can } from "./lib/functions.ts";
import { displayName, nameOf } from "./lib/names.ts";
import {
	activeContactOf,
	isAnswer,
	isOpenRequest,
	isPerkExpired,
	openRequestsOf,
	PERK_REQUEST_LIST_CAP,
	PERK_REQUESTS_PER_PERK_CAP,
	type PerkRequestStatus,
} from "./lib/perks.ts";
import { readOnce, type Readers } from "./lib/readOnce.ts";
import { getOrRefuse, refuse, unwrap } from "./lib/result.ts";
import { optionalCappedText, TEXT_MAX } from "./lib/validate.ts";
import { notify } from "./notify/notify.ts";
import { perkRequestStatus } from "./schema.ts";

/** A request as the board tracks it, with every name it shows joined in. */
export type PerkRequestRow = {
	_id: Id<"perkRequests">;
	perkId: Id<"perks">;
	personId: Id<"people">;
	requesterName: string;
	requesterEmail: string;
	ventureName?: string;
	perkTitle: string;
	partner: string;
	/** Absent when the perk has no contact, or its contact's row is gone or
	 *  can no longer act as one (`isActiveContact`), as on `listPerks`. */
	contactName?: string;
	requestedAt: number;
	note?: string;
	status: PerkRequestStatus;
	statusAt: number;
	statusByName?: string;
};

/** A member's own open request. No status: where it stands is the board's
 *  business. */
export type MyOpenPerkRequest = {
	perkId: Id<"perks">;
	/** The perk's title, or "Removed perk" once the perk is gone. */
	perkTitle: string;
	requestedAt: number;
	note?: string;
};

/** The perk's contact's display name while `isActiveContact` says they can
 *  act as one: the rule `listPerks` joins by, so the board's lists and the
 *  sheet agree on who the contact is. */
async function contactNameOf(
	readers: Readers,
	perk: Doc<"perks">,
	now: number
): Promise<string | undefined> {
	const contact = await activeContactOf(readers, perk.contactId, now);
	return contact === undefined ? undefined : displayName(contact);
}

/** Null once the perk or the requester is gone: the board has nothing left
 *  to act on, and the perk purge or the erasure deletes the row soon after. */
async function joinRequest(
	readers: Readers,
	request: Doc<"perkRequests">,
	now: number
): Promise<PerkRequestRow | null> {
	const [requester, perk] = await Promise.all([
		readers.person(request.personId),
		readers.perk(request.perkId),
	]);
	if (!requester || !perk) return null;
	const [contactName, statusByName] = await Promise.all([
		contactNameOf(readers, perk, now),
		nameOf(readers, request.statusById),
	]);
	return {
		_id: request._id,
		perkId: request.perkId,
		personId: request.personId,
		requesterName: displayName(requester),
		requesterEmail: requester.email,
		...(requester.venture?.name !== undefined && {
			ventureName: requester.venture.name,
		}),
		perkTitle: perk.title,
		partner: perk.partner,
		...(contactName !== undefined && { contactName }),
		requestedAt: request.requestedAt,
		...(request.note !== undefined && { note: request.note }),
		status: request.status,
		statusAt: request.statusAt,
		...(statusByName !== undefined && { statusByName }),
	};
}

async function joinRequests(
	context: QueryCtx,
	requests: readonly Doc<"perkRequests">[]
): Promise<PerkRequestRow[]> {
	const readers = readOnce(context);
	// One instant for the whole run: every row judges its contact alike.
	const now = Date.now();
	const rows = await asyncMap(requests, (request) =>
		joinRequest(readers, request, now)
	);
	return rows.filter((row): row is PerkRequestRow => row !== null);
}

/** Logs a request made or moved to `event` in the activity log, in the same
 *  mutation as the row change. `perkTitle` is the label, absent when the perk
 *  is gone. */
export async function appendPerkEvent(
	context: MutationCtx,
	request: Pick<Doc<"perkRequests">, "_id" | "personId" | "perkId">,
	{
		event,
		at,
		actorId,
		perkTitle,
	}: {
		event: PerkRequestStatus;
		at: number;
		actorId: Id<"people">;
		perkTitle: string | undefined;
	}
): Promise<void> {
	const common = {
		at,
		actorId,
		personId: request.personId,
		entity: entityKey("perkRequests", request._id),
		related: entityKey("perks", request.perkId),
		...(perkTitle !== undefined && { label: perkTitle }),
		details: { type: "perkRequest" as const, status: event },
	};
	await logActivity(
		context,
		event === "requested"
			? { kind: "perkRequest.requested", ...common }
			: { kind: "perkRequest.status", ...common }
	);
}

/** The person's open request for this perk, if any. Newest first, since an
 *  open request is normally the latest. Capped like a perk's own request
 *  list, which one person's history with that perk never comes near. */
async function openRequestFor(
	context: QueryCtx,
	personId: Id<"people">,
	perkId: Id<"perks">
): Promise<Doc<"perkRequests"> | undefined> {
	const requests = await context.db
		.query("perkRequests")
		.withIndex("by_personId_and_perkId", (range) =>
			range.eq("personId", personId).eq("perkId", perkId)
		)
		.order("desc")
		.take(PERK_REQUESTS_PER_PERK_CAP);
	return requests.find((request) => isOpenRequest(request.status));
}

/**
 * A member asks for a perk, and its contact hears about it through the
 * notification system. One open request per person per perk: asking again
 * while one is open returns that one, so a double click or a second tab makes
 * one row and one notification. The check runs before the expiry and note
 * checks, so a member whose request is already open gets it back, never an
 * expiry or note refusal.
 */
export const requestPerk = can("view")
	.the("Perks")
	.viaCli({
		command: "perks.request",
		entity: "perk request",
		done: "requested",
		action: "request",
		target: "result",
		describe:
			"Record a perk request for the caller, or return the caller's open request for that perk, and tell the perk's contact.",
		whenToUse:
			"Use when the caller themselves asks for a perk. It records the request under the signed-in person, not under a member who asked the board by email, WhatsApp or a call.",
		approval: ["notify"],
		notified: "the perk's contact, or the board",
	})
	.asMutation({
		args: { perkId: v.id("perks"), note: v.optional(v.string()) },
		handler: async (
			context,
			{ perkId, note }
		): Promise<Id<"perkRequests">> => {
			const perk = await getOrRefuse(context.db, perkId, {
				type: "PerkNotFound",
			});
			const openRequest = await openRequestFor(
				context,
				context.viewer._id,
				perkId
			);
			if (openRequest) return openRequest._id;
			const now = Date.now();
			if (isPerkExpired(perk.validUntil, now))
				return refuse({ type: "PerkExpired" });
			const storedNote = unwrap(optionalCappedText(note, TEXT_MAX));
			const requestId = await context.db.insert("perkRequests", {
				perkId,
				personId: context.viewer._id,
				requestedAt: now,
				...(storedNote !== undefined && { note: storedNote }),
				status: "requested",
				statusAt: now,
			});
			await appendPerkEvent(
				context,
				{ _id: requestId, personId: context.viewer._id, perkId },
				{
					event: "requested",
					at: now,
					actorId: context.viewer._id,
					perkTitle: perk.title,
				}
			);
			await notify(context, "perkRequested", {
				requestId,
				perkId,
				...(perk.contactId !== undefined && {
					contactId: perk.contactId,
				}),
				perkTitle: perk.title,
				partner: perk.partner,
				requesterName: displayName(context.viewer),
			});
			return requestId;
		},
	});

/** The caller's open requests: what the sheet shows as "Requested on". */
export const myOpenPerkRequests = can("view")
	.the("Perks")
	.viaCli({
		command: "perks.my-open-requests",
		entity: "perk request",
		done: "listed",
		action: "list",
		target: "none",
		describe: "The caller's own open perk requests.",
		whenToUse:
			"Use when the board member asks which perks they are waiting on, or whether their own request is still open.",
		row: { label: "perkTitle", facts: ["requestedAt", "note"] },
	})
	.asQuery({
		args: {},
		handler: async (context): Promise<MyOpenPerkRequest[]> => {
			const open = await openRequestsOf(context, context.viewer._id);
			return Promise.all(
				open.map(async ({ perkId, requestedAt, note }) => {
					const perk = await context.db.get(perkId);
					return {
						perkId,
						perkTitle: perk?.title ?? "Removed perk",
						requestedAt,
						...(note !== undefined && { note }),
					};
				})
			);
		},
	});

/** The board's request list: the joined rows, and whether the read stopped
 *  at the cap, so older requests exist that it does not hold. */
type PerkRequestList = {
	requests: PerkRequestRow[];
	capped: boolean;
};

/**
 * Every request the board tracks, newest first, with names joined in. Only
 * the newest PERK_REQUEST_LIST_CAP: that is the history the Requests tab
 * groups and exports. It stays one live query, not the door log's floored
 * pages, so a status change on an old request still shows. `capped` counts
 * the rows read, before the join drops any whose perk or requester is gone.
 */
export const listPerkRequests = can("manage")
	.the("Perks")
	.viaCli({
		command: "perks.list-requests",
		entity: "perk request",
		done: "listed",
		action: "list",
		target: "none",
		describe:
			"Every perk request the board tracks, newest first, up to the list cap, with names joined in.",
		whenToUse:
			"Use when the board asks which perk requests are open, who asked for what, or wants to review requests across all perks.",
		row: {
			items: "requests",
			label: "perkTitle",
			facts: ["requesterName", "status"],
		},
		next: ["perks.decide"],
	})
	.asQuery({
		args: {},
		handler: async (context): Promise<PerkRequestList> => {
			const requests = await context.db
				.query("perkRequests")
				.withIndex("by_requestedAt")
				.order("desc")
				.take(PERK_REQUEST_LIST_CAP);
			return {
				requests: await joinRequests(context, requests),
				capped: requests.length === PERK_REQUEST_LIST_CAP,
			};
		},
	});

/** One perk's requests for its sheet, newest first. Capped like the event
 *  roster: far above real volume, and it bounds one response. */
export const listRequestsForPerk = can("manage")
	.the("Perks")
	.viaCli({
		command: "perks.list-requests-for-perk",
		entity: "perk request",
		done: "listed",
		action: "list",
		target: "none",
		describe:
			"The requests made for one perk, newest first, up to the cap.",
		whenToUse:
			"Use when the board asks who has asked for one particular perk, such as a partner's discount.",
		row: { label: "requesterName", facts: ["status", "requestedAt"] },
		next: ["perks.decide"],
	})
	.asQuery({
		args: { perkId: v.id("perks") },
		handler: async (context, { perkId }): Promise<PerkRequestRow[]> => {
			const requests = await context.db
				.query("perkRequests")
				.withIndex("by_perkId_and_requestedAt", (range) =>
					range.eq("perkId", perkId)
				)
				.order("desc")
				.take(PERK_REQUESTS_PER_PERK_CAP);
			return joinRequests(context, requests);
		},
	});

/** One request for its sheet, joined like a list row. Null once the
 *  request, its perk or its requester is gone. A malformed id is refused by
 *  the argument check; the web reads its link before it asks. */
export const getPerkRequest = can("manage")
	.the("Perks")
	.viaCli({
		command: "perks.get-request",
		entity: "perk request",
		done: "shown",
		action: "show",
		target: "none",
		describe:
			"One perk request with its perk and names joined in, or null when the request, its perk or its requester is gone.",
		whenToUse:
			"Use when the board needs the current state of one perk request, such as before recording a decision on it.",
		next: ["perks.decide"],
	})
	.asQuery({
		args: { requestId: v.id("perkRequests") },
		handler: async (context, args): Promise<PerkRequestRow | null> => {
			const request = await context.db.get(args.requestId);
			return request
				? joinRequest(readOnce(context), request, Date.now())
				: null;
		},
	});

// legacy:start old-log-endpoints
export { perkRequestHistory } from "./legacy/logCompat.ts";
// legacy:end old-log-endpoints

/** Moves `request` to `status`: stamps who moved it, logs the event, and
 *  tells the requester when it lands on an answer. */
async function moveRequest(
	context: MutationCtx,
	request: Doc<"perkRequests">,
	status: PerkRequestStatus,
	actorId: Id<"people">
): Promise<void> {
	const now = Date.now();
	const perk = await context.db.get(request.perkId);
	await appendPerkEvent(context, request, {
		event: status,
		at: now,
		actorId,
		perkTitle: perk?.title,
	});
	await context.db.patch(request._id, {
		status,
		statusAt: now,
		statusById: actorId,
	});
	if (perk && isAnswer(status)) {
		await notify(context, "perkRequestOutcome", {
			requestId: request._id,
			perkId: perk._id,
			personId: request.personId,
			partner: perk.partner,
			perkTitle: perk.title,
			outcome: status,
		});
	}
}

/** Any board member moves a request to any status. The stamp records who
 *  moved it and when. Landing on an answer (Granted or Declined) that differs
 *  from the request's status tells the requester; nothing else does. The
 *  status it already has is a no-op. */
export const setPerkRequestStatus = can("manage")
	.the("Perks")
	.viaCli({
		command: "perks.decide",
		entity: "perk request",
		done: "decided",
		action: "decide",
		target: "requestId",
		describe: "Record a board decision on a perk request.",
		whenToUse:
			"Use when a member's perk request has been answered anywhere (email, WhatsApp, a call), so J floor shows the outcome and the member is told.",
		approval: ["notify"],
		notified: "the requester",
		next: ["perks.list-requests"],
	})
	.asMutation({
		args: { requestId: v.id("perkRequests"), status: perkRequestStatus },
		handler: async (context, { requestId, status }): Promise<null> => {
			const request = await getOrRefuse(context.db, requestId, {
				type: "PerkRequestNotFound",
			});
			// Moving to where it already is changes nothing: no stamp, no event,
			// no notification.
			if (status !== request.status)
				await moveRequest(context, request, status, context.viewer._id);
			return null;
		},
	});
