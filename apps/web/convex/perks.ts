/* oxlint-disable max-lines -- perk constants, rules and their CLI annotations are one cohesive module; the annotations are most of its length */
import { asyncMap } from "convex-helpers";
import { v } from "convex/values";
import { err, ok, Result } from "neverthrow";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { perkPath, perkRequestPath } from "./emails/urls.ts";
import { entityKey } from "./lib/activity/entry.ts";
import { fieldChanges, updateDetails } from "./lib/activity/fieldEdits.ts";
import { logActivity } from "./lib/activity/log.ts";
import type { InputError } from "./lib/errors/input.ts";
import type { PerksError } from "./lib/errors/perks.ts";
import { can, internalMutation } from "./lib/functions.ts";
import { displayName } from "./lib/names.ts";
import { checkPersonReference } from "./lib/peopleRefs.ts";
import {
	activeContactOf,
	isActiveContact,
	isPerkExpired,
	openRequestsOf,
	parsePerkDate,
} from "./lib/perks.ts";
import { isAllowed } from "./lib/permissions.ts";
import { readOnce, type Readers } from "./lib/readOnce.ts";
import { getOrRefuse, unwrap } from "./lib/result.ts";
import { normalizeHttpUrl } from "./lib/safeUrl.ts";
import {
	checkLength,
	clearable,
	normalizeText,
	NAME_MAX,
	requiredText,
	TEXT_MAX,
} from "./lib/validate.ts";
import { notify } from "./notify/notify.ts";
import { perkCategory } from "./schema.ts";

// The perk catalog: the deals the board has negotiated with partners.
// Requests against a perk live in perkRequests.ts.

// As in events.ts: a perk's request history can outgrow one transaction's
// read/write limits, so deleting a perk purges it in bounded,
// self-rescheduling batches.
const BATCH_SIZE = 200;

/** A perk as the page lists it, with its contact's names joined in. Both are
 *  absent when the perk has no contact, or its contact's row is gone or
 *  can no longer act as one (`isActiveContact`). */
export type PerkRow = Doc<"perks"> & {
	contactName?: string;
	contactFirstName?: string;
};

/** The fields a board member types, as they are stored. */
type PerkText = {
	partner: string;
	title: string;
	terms: string;
	link?: string | undefined;
	validUntil?: string | undefined;
};

/** The same fields as an update sends them: absent keeps, null clears. */
type PerkTextUpdate = {
	partner?: string;
	title?: string;
	terms?: string;
	link?: string | null;
	validUntil?: string | null;
};

/** A link as it is stored: none when blank, else the normalised http(s)
 *  address. Members open it from the sheet, so `javascript:`, `data:` and
 *  the like are refused. */
function cleanLink(
	link: string | undefined
): Result<string | undefined, PerksError> {
	const text = normalizeText(link);
	if (text === undefined || text === null) return ok(undefined);
	const normalized = normalizeHttpUrl(text);
	return normalized === null
		? err({ type: "PerkLinkInvalid" })
		: ok(normalized);
}

/** An end date as it is stored: none when absent, else a real calendar day. */
function cleanValidUntil(
	validUntil: string | undefined
): Result<string | undefined, PerksError> {
	return validUntil === undefined ? ok(undefined) : parsePerkDate(validUntil);
}

/** The typed fields as they must be stored: trimmed, the required ones
 *  present, each within its cap. */
function cleanPerkText(
	fields: PerkText
): Result<PerkText, PerksError | InputError> {
	const refusal: PerksError = { type: "PerkFieldRequired" };
	return Result.combine([
		requiredText(fields.partner, refusal),
		requiredText(fields.title, refusal),
		requiredText(fields.terms, refusal),
	]).andThen(([partner, title, terms]) =>
		checkLength(partner, NAME_MAX)
			.andThen(() => checkLength(title, NAME_MAX))
			.andThen(() => checkLength(terms, TEXT_MAX))
			.andThen(() => checkLength(fields.link, TEXT_MAX))
			.andThen(() => cleanLink(fields.link))
			.andThen((link) =>
				cleanValidUntil(fields.validUntil).map((validUntil) => ({
					partner,
					title,
					terms,
					link,
					validUntil,
				}))
			)
	);
}

/** An optional field after an update: absent keeps what is stored, null
 *  clears it (the rule `withNullsCleared` applies to a raw patch). */
function updatedOptional(
	supplied: string | null | undefined,
	stored: string | undefined
): string | undefined {
	return supplied === undefined ? stored : (supplied ?? undefined);
}

/** The typed fields once an update is merged over the stored perk. */
function mergedText(existing: Doc<"perks">, update: PerkTextUpdate): PerkText {
	return {
		partner: update.partner ?? existing.partner,
		title: update.title ?? existing.title,
		terms: update.terms ?? existing.terms,
		link: updatedOptional(update.link, existing.link),
		validUntil: updatedOptional(update.validUntil, existing.validUntil),
	};
}

/** The contact is told about every request for the perk, so they must be
 *  able to act on one now. The rule is `isActiveContact`, which the
 *  `perkRequested` audience uses too; this only names the refusal. */
async function checkContact(
	context: QueryCtx,
	contactId: Id<"people">,
	now: number
): Promise<Result<void, PerksError>> {
	const contact = await checkPersonReference<PerksError>(
		context,
		contactId,
		{ now, isEligible: isActiveContact },
		{ type: "PerkContactNotBoard" }
	);
	return contact.isErr() ? err(contact.error) : ok();
}

/**
 * The perk with its contact's names joined in, while `isActiveContact` says
 * they can act as one: a contact who was erased, demoted or whose window
 * closed is no contact, as the `perkRequested` audience has it, so members
 * see "No contact" and the board is asked to pick one.
 */
async function withContactNames(
	readers: Readers,
	perk: Doc<"perks">,
	now: number
): Promise<PerkRow> {
	const contact = await activeContactOf(readers, perk.contactId, now);
	if (contact === undefined) return perk;
	return {
		...perk,
		contactName: displayName(contact),
		// The member's "Request sent" toast greets the contact by it.
		contactFirstName: contact.firstName,
	};
}

/** Names compare by English rules on every server, whatever its default
 *  locale, and both keys by the same ones. */
const SORT_LOCALE = "en";
const SORT_OPTIONS: Intl.CollatorOptions = { sensitivity: "variant" };

/** Partner A to Z, then each partner's perks by title. */
function byPartnerThenTitle(first: PerkRow, second: PerkRow): number {
	return (
		first.partner.localeCompare(
			second.partner,
			SORT_LOCALE,
			SORT_OPTIONS
		) || first.title.localeCompare(second.title, SORT_LOCALE, SORT_OPTIONS)
	);
}

/**
 * The perks someone who may not manage perks sees: the ones they can still
 * request, plus any expired one they have an open request on, so a request
 * in progress never drops out of sight.
 */
export async function requestablePerks(
	context: QueryCtx,
	viewerId: Id<"people">,
	perks: Doc<"perks">[],
	now: number
): Promise<Doc<"perks">[]> {
	const open = await openRequestsOf(context, viewerId);
	const openPerkIds = new Set<string>(open.map((request) => request.perkId));
	return perks.filter(
		(perk) =>
			openPerkIds.has(perk._id) || !isPerkExpired(perk.validUntil, now)
	);
}

export const listPerks = can("view")
	.the("Perks")
	.viaCli({
		command: "perks.list",
		entity: "perk",
		done: "listed",
		action: "list",
		target: "none",
		describe:
			"The perks the caller can see, with their contacts' names, sorted by partner then title.",
		whenToUse:
			"Use when someone asks which perks there are, or wants a partner's terms before requesting or changing a perk.",
		row: { label: "title", facts: ["partner", "validUntil"] },
		next: ["perks.request", "perks.update"],
	})
	.asQuery({
		args: {},
		handler: async (context): Promise<PerkRow[]> => {
			// Every community tier browses perks and may request one. Staff get
			// the door and the board contacts only, as with Events.
			// The board curates a handful of perks, and the page lists them all.
			const all = await context.db.query("perks").collect();
			const now = Date.now();
			// Who may manage perks keeps expired ones in view, to renew or
			// remove them.
			const perks = isAllowed(context.viewer).to("manage").the("Perks")
				? all
				: await requestablePerks(context, context.viewer._id, all, now);
			// Each contact is read once, however many perks name them.
			const readers = readOnce(context);
			const rows = await asyncMap(perks, (perk) =>
				withContactNames(readers, perk, now)
			);
			return rows.sort(byPartnerThenTitle);
		},
	});

export const createPerk = can("create")
	.the("Perks")
	.viaCli({
		command: "perks.create",
		entity: "perk",
		done: "created",
		action: "create",
		target: "result",
		describe: "Add a perk that members can request, with its contact.",
		whenToUse:
			"Use when a partner offers a new perk by email, WhatsApp or a call and the board wants members to see it. Every community member is told, unless the perk's end date has already passed.",
		approval: ["notify"],
		next: ["perks.list"],
	})
	.asMutation({
		args: {
			partner: v.string(),
			title: v.string(),
			terms: v.string(),
			category: perkCategory,
			contactId: v.id("people"),
			link: v.optional(v.string()),
			validUntil: v.optional(v.string()),
		},
		handler: async (
			context,
			{ category, contactId, ...typed }
		): Promise<Id<"perks">> => {
			const text = unwrap(cleanPerkText(typed));
			const now = Date.now();
			unwrap(await checkContact(context, contactId, now));
			const perkId = await context.db.insert("perks", {
				partner: text.partner,
				title: text.title,
				terms: text.terms,
				...(text.link !== undefined && { link: text.link }),
				...(text.validUntil !== undefined && {
					validUntil: text.validUntil,
				}),
				category,
				contactId,
				createdBy: context.viewer._id,
				createdAt: now,
			});
			await logActivity(context, {
				kind: "perk.created",
				actorId: context.viewer._id,
				entity: entityKey("perks", perkId),
				label: text.title,
				details: { type: "none" },
			});
			// A perk entered after its last day is a record, not news.
			if (!isPerkExpired(text.validUntil, now)) {
				await notify(context, "perkAdded", {
					perkId,
					partner: text.partner,
					perkTitle: text.title,
					addedBy: context.viewer._id,
				});
			}
			return perkId;
		},
	});

export const updatePerk = can("manage")
	.the("Perks")
	.viaCli({
		command: "perks.update",
		entity: "perk",
		done: "updated",
		action: "update",
		target: "perkId",
		describe:
			"Change one or more fields of a perk; fields not given keep their stored value.",
		whenToUse:
			"Use when a partner's terms, link, end date or contact change and the perk needs correcting. A newly chosen contact must still be able to act as one.",
		approval: [],
		next: ["perks.list"],
	})
	.asMutation({
		args: {
			perkId: v.id("perks"),
			partner: v.optional(v.string()),
			title: v.optional(v.string()),
			terms: v.optional(v.string()),
			category: v.optional(perkCategory),
			contactId: v.optional(v.id("people")),
			link: clearable(v.string()),
			validUntil: clearable(v.string()),
		},
		handler: async (
			context,
			{ perkId, category, contactId, ...update }
		): Promise<null> => {
			const now = Date.now();
			const existing = await getOrRefuse(context.db, perkId, {
				type: "PerkNotFound",
			});
			// Only a newly chosen contact is checked: an edit to the terms must
			// still save after the current contact has stepped down.
			if (contactId !== undefined)
				unwrap(await checkContact(context, contactId, now));
			// Each sheet field autosaves on its own, so merge the supplied field(s)
			// over the row and validate the RESULT: a lone edit must not blank a
			// required field. A cleared link or end date patches as undefined,
			// which removes it.
			const text = unwrap(cleanPerkText(mergedText(existing, update)));
			const patch = {
				...text,
				category: category ?? existing.category,
				contactId: contactId ?? existing.contactId,
			};
			await context.db.patch(perkId, patch);
			const changes = fieldChanges("perks", existing, patch);
			if (changes.length > 0)
				await logActivity(context, {
					kind: "perk.updated",
					actorId: context.viewer._id,
					entity: entityKey("perks", perkId),
					label: text.title,
					details: updateDetails(changes),
				});
			return null;
		},
	});

export const deletePerk = can("manage")
	.the("Perks")
	.viaCli({
		command: "perks.delete",
		entity: "perk",
		done: "deleted",
		action: "delete",
		target: "perkId",
		describe: "Delete a perk.",
		whenToUse:
			"Use when the board retires a perk for good. J floor removes the perk from the list once a board member approves the delete.",
		approval: ["delete"],
		next: ["perks.list"],
	})
	.asMutation({
		args: { perkId: v.id("perks") },
		handler: async (context, { perkId }): Promise<null> => {
			// A second click or tab finds it gone and does nothing: the first
			// delete already queued the purge (lib/cascadeTriggers).
			const perk = await context.db.get(perkId);
			if (perk) {
				await context.db.delete(perkId);
				await logActivity(context, {
					kind: "perk.deleted",
					actorId: context.viewer._id,
					entity: entityKey("perks", perkId),
					label: perk.title,
					details: { type: "none" },
				});
			}
			return null;
		},
	});

/** Delete at most `limit` notification-history rows linking to `path`;
 *  returns how many went. */
async function deleteNotificationsAt(
	context: MutationCtx,
	path: string,
	limit: number
): Promise<number> {
	const rows = await context.db
		.query("notifications")
		.withIndex("by_url", (range) => range.eq("url", path))
		.take(limit);
	for (const row of rows) await context.db.delete(row._id);
	return rows.length;
}

/**
 * Bounded batch delete of one perk's requests over the
 * `by_perkId_and_requestedAt` index. Reschedules itself while a batch comes
 * back full; deleting shrinks the range it reads, so it converges, as in
 * `purgeEventAttendance`. Each deleted request queues the purge of its own
 * notifications (`purgeRequestNotifications`, from the delete trigger in
 * lib/cascadeTriggers).
 */
export const purgePerkRequests = internalMutation({
	args: { perkId: v.id("perks") },
	handler: async (context, { perkId }): Promise<null> => {
		const rows = await context.db
			.query("perkRequests")
			.withIndex("by_perkId_and_requestedAt", (range) =>
				range.eq("perkId", perkId)
			)
			.take(BATCH_SIZE);
		for (const row of rows) await context.db.delete(row._id);
		if (rows.length === BATCH_SIZE) {
			await context.scheduler.runAfter(
				0,
				internal.perks.purgePerkRequests,
				{ perkId }
			);
		}
		return null;
	},
});

/**
 * Bounded batch delete of the notification-history rows that link to one
 * perk request (`perkRequested`), over `by_url`. Reschedules itself while a
 * batch comes back full; deleting shrinks the range it reads, so it
 * converges.
 */
export const purgeRequestNotifications = internalMutation({
	args: { requestId: v.id("perkRequests") },
	handler: async (context, { requestId }): Promise<null> => {
		const deleted = await deleteNotificationsAt(
			context,
			perkRequestPath(requestId),
			BATCH_SIZE
		);
		if (deleted === BATCH_SIZE) {
			await context.scheduler.runAfter(
				0,
				internal.perks.purgeRequestNotifications,
				{ requestId }
			);
		}
		return null;
	},
});

/**
 * Bounded batch delete of the notification-history rows that link to one
 * perk (`perkAdded`, `perkExpiringSoon`, `perkRequestOutcome`), over
 * `by_url`. Reschedules itself while a batch comes back full; deleting
 * shrinks the range it reads, so it converges.
 */
export const purgePerkNotifications = internalMutation({
	args: { perkId: v.id("perks") },
	handler: async (context, { perkId }): Promise<null> => {
		const deleted = await deleteNotificationsAt(
			context,
			perkPath(perkId),
			BATCH_SIZE
		);
		if (deleted === BATCH_SIZE) {
			await context.scheduler.runAfter(
				0,
				internal.perks.purgePerkNotifications,
				{ perkId }
			);
		}
		return null;
	},
});
