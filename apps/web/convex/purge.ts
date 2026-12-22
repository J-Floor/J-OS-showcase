import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { logActivity } from "./lib/activity/log.ts";
import { searchTextFor } from "./lib/activity/searchText.ts";
import { eraseAuthRecords, eraseLogin } from "./lib/authRecords.ts";
import { abandoned, purgeConfirmTokens } from "./lib/confirmToken.ts";
import { peopleByEmail } from "./lib/emailAddress.ts";
import {
	addressesHeldBy,
	addressesOf,
	legacyAddressRows,
	goesWithPerson,
	unknownActor,
} from "./lib/erasure.ts";
import { internalMutation } from "./lib/functions.ts";
import { displayName } from "./lib/names.ts";
import {
	documentsNaming,
	type Naming,
	readBudget,
	type ReadBudget,
	stripPersonId,
	takeCharged,
} from "./lib/peopleRefs.ts";
import { personStateOf } from "./lib/personState.ts";
import { unwrapLogged } from "./lib/result.ts";
import { removeChatFromTv } from "./lib/tv/chatSlideSource.ts";
import { withoutSystemFields } from "./people.ts";

// Convex mutations are transactions with limits on documents read and
// written; the application and visitor sign-up forms are both public and
// unauthenticated, so `people` at tier `prospect` or `visitor` is exactly the
// table a bot can flood without limit. A cap here keeps a single run well
// inside those limits even under a spam spike,
// at the cost of spreading a large backlog over more than one night — a
// purge that clears 200 rows a night still drains the backlog, whereas one
// that reads the whole table and aborts clears nothing. The nightly cadence
// (Task 22) is what makes that an acceptable trade rather than a lost purge.
export const BATCH_SIZE = 200;

/** Writes one `purgeUnverified` run may make across all its sign-ups, so a
 *  spike of abandoned rows cannot exceed the transaction's write limit. A
 *  phase only starts while the budget still covers a full batch of writes, so
 *  the run never goes over this. */
export const PURGE_WRITE_BUDGET = 1000;

/** True while the run's budget covers one more full batch of writes. */
function hasRoom(budget: { left: number }): boolean {
	return budget.left >= BATCH_SIZE;
}

/**
 * Delete sign-ups that were never confirmed. The magic link is already dead at
 * token expiry (VERIFY_TTL_MS, 7 days), so nothing is lost: a returning person
 * simply submits again and gets a fresh one.
 *
 * These rows hold a real name, email and phone belonging to someone who never
 * confirmed they wanted anything from J Floor, and they include bot submissions
 * and typo'd addresses that could never be confirmed. Deleting is the point.
 *
 * Logged, not silent — a spike in `purgeLog` is how a broken verification email
 * surfaces, because otherwise that failure looks identical to nobody applying.
 */
export const purgeUnverified = internalMutation({
	args: {},
	handler: async (context) => {
		const now = Date.now();
		const prospects = await context.db
			.query("people")
			.withIndex("by_tier_and_formerOf", (range) =>
				range.eq("tier", "prospect")
			)
			.take(BATCH_SIZE);
		let count = 0;
		const budget = { left: PURGE_WRITE_BUDGET };
		for (const person of prospects) {
			if (!hasRoom(budget)) break;
			if (!(await abandoned(context.db, person, now))) continue;
			if (await deleteAbandoned(context, person._id, budget)) count++;
		}
		const visitors = await context.db
			.query("people")
			.withIndex("by_tier_and_formerOf", (range) =>
				range.eq("tier", "visitor")
			)
			.take(BATCH_SIZE);
		for (const person of visitors) {
			if (!hasRoom(budget)) break;
			if (!(await abandoned(context.db, person, now))) continue;
			if (await deleteAbandoned(context, person._id, budget)) count++;
		}
		const tokens = await purgeConfirmTokens(context, now, BATCH_SIZE);
		await context.db.insert("purgeLog", { at: now, count });
		if (count > 0)
			await logActivity(context, {
				kind: "system.prospects_purged",
				system: true,
				details: { type: "count", count },
			});
		return { count, tokens };
	},
});

/**
 * Clears the rows that name an abandoned person: their activity, the rows they
 * acted on (kept, with the actor shown as `unknown`), and their events. Each
 * phase runs only while the budget covers a full batch, and a phase that
 * fills its batch stops the run for this person until the next run. Returns
 * true when all three phases came back short, so the person row can go.
 */
async function clearRows(
	context: MutationCtx,
	personId: Id<"people">,
	budget: { left: number }
): Promise<boolean> {
	return (
		(await clearActivity(context, personId, budget)) &&
		(await clearActed(context, personId, budget)) &&
		(await clearEvents(context, personId, budget))
	);
}

async function clearActivity(
	context: MutationCtx,
	personId: Id<"people">,
	budget: { left: number }
): Promise<boolean> {
	if (!hasRoom(budget)) return false;
	const rows = await context.db
		.query("activityLog")
		.withIndex("by_personId_and_at", (range) =>
			range.eq("personId", personId)
		)
		.take(BATCH_SIZE);
	for (const row of rows) await context.db.delete(row._id);
	budget.left -= rows.length;
	return rows.length < BATCH_SIZE && hasRoom(budget);
}

async function clearActed(
	context: MutationCtx,
	personId: Id<"people">,
	budget: { left: number }
): Promise<boolean> {
	if (!hasRoom(budget)) return false;
	const rows = await context.db
		.query("activityLog")
		.withIndex("by_actorId_and_at", (range) =>
			range.eq("actorId", personId)
		)
		.take(BATCH_SIZE);
	for (const row of rows)
		await context.db.patch(row._id, {
			actorId: undefined,
			actor: "unknown",
			searchText: await searchTextFor(context, {
				...row,
				actorId: undefined,
			}),
		});
	budget.left -= rows.length;
	return rows.length < BATCH_SIZE && hasRoom(budget);
}

// dry-ignore -- the same batch delete over the pre-migration personEvents table; it goes with that table (legacy/registry.ts)
async function clearEvents(
	context: MutationCtx,
	personId: Id<"people">,
	budget: { left: number }
): Promise<boolean> {
	if (!hasRoom(budget)) return false;
	const events = await context.db
		.query("personEvents")
		.withIndex("by_personId_and_at", (range) =>
			range.eq("personId", personId)
		)
		.take(BATCH_SIZE);
	for (const event of events) await context.db.delete(event._id);
	budget.left -= events.length;
	return events.length < BATCH_SIZE && hasRoom(budget);
}

/**
 * Delete an abandoned person with their activity, events and `personState` row.
 * Returns false when the rows are not all cleared this run, so the person stays
 * for the next one and no row is ever left naming a person who is gone. The
 * final two writes run only after the budget has covered a full batch.
 */
async function deleteAbandoned(
	context: MutationCtx,
	personId: Id<"people">,
	budget: { left: number }
): Promise<boolean> {
	if (!(await clearRows(context, personId, budget))) return false;
	const state = await personStateOf(context, personId);
	if (state) {
		await context.db.delete(state._id);
		budget.left -= 1;
	}
	await context.db.delete(personId);
	budget.left -= 1;
	return true;
}

/**
 * Whether `row`'s legacy `hostedBy` names `host`: it holds their display name
 * and no other host's id says otherwise. Read from the row as stored, before
 * the host's id is stripped from it.
 */
function isLegacyHost(row: object, host: Doc<"people">): boolean {
	const { hostedBy, hostedById } = row as Partial<Doc<"people">>;
	return (
		hostedBy === displayName(host) &&
		(hostedById === undefined || hostedById === host._id)
	);
}

type ErasureOutcome = "deleted" | "stripped" | "kept";

/** A chat opinion that quotes the person leaves the TV in the same transaction as its delete. */
async function leaveTvFirst(
	context: MutationCtx,
	table: string,
	doc: Naming["doc"]
): Promise<void> {
	if (table !== "chatSuggestions") return;
	const { _id } = doc as unknown as Doc<"chatSuggestions">;
	await removeChatFromTv(context, _id);
}

/** Delete a document the person owns or is quoted in, or strip their id from one that only
 *  names them. */
async function eraseDocument(
	context: MutationCtx,
	person: Doc<"people">,
	{ table, doc }: Naming
): Promise<ErasureOutcome> {
	if (doc._id === person._id) return "kept";
	const fields = withoutSystemFields(doc);
	if (goesWithPerson(table, fields, person._id)) {
		if (table === "signatures") {
			const { fileId } = doc as unknown as Doc<"signatures">;
			if (fileId) await context.storage.delete(fileId);
		}
		await leaveTvFirst(context, table, doc);
		await context.db.delete(doc._id);
		return "deleted";
	}
	const { value, changed } = stripPersonId(fields, person._id);
	// The legacy host field names a host by display name only.
	const isHost = table === "people" && isLegacyHost(fields, person);
	if (isHost) delete (value as { hostedBy?: string }).hostedBy;
	if (!changed && !isHost) return "kept";
	const kept = unknownActor(table, fields, value, person._id);
	// An activity row the person made keeps its text without their name.
	const keptRow =
		kept === value
			? kept
			: {
					...kept,
					searchText: await searchTextFor(context, {
						...(fields as unknown as Doc<"activityLog">),
						actorId: undefined,
					}),
				};
	await context.db.replace(doc._id, keptRow);
	return "stripped";
}

async function erasePerson(
	context: MutationCtx,
	{
		person,
		budget,
		tally,
		used,
	}: {
		person: Doc<"people">;
		budget: ReadBudget;
		tally: { deleted: number; stripped: number };
		used: Set<string>;
	}
): Promise<void> {
	const namings = unwrapLogged(
		await documentsNaming(context, person._id, budget),
		"Purge"
	);
	for (const address of addressesOf(person, namings)) used.add(address);
	for (const naming of namings) {
		const outcome = await eraseDocument(context, person, naming);
		if (outcome === "deleted") tally.deleted++;
		if (outcome === "stripped") tally.stripped++;
	}
	await context.db.delete(person._id);
	tally.deleted++;
}

/**
 * Erase one person by email (a deletion request, or a test or duplicate
 * account). Every document the schema says can name them is walked
 * (`lib/peopleRefs#documentsNaming`): what they own (`personId` is theirs) is
 * deleted with any stored file it points to (the signed agreement PDF), and
 * every other document has their id stripped, so a task they were on loses
 * them as assignee and creator but stays.
 *
 * Every address they have used (`lib/erasure#addressesOf`, read before their
 * history is deleted) is erased too, unless someone else holds it now: the
 * sign-in records and per-address rate-limit buckets, and the door-log rows
 * written before `personId` was stored, which carry only the address. A
 * door-log row carrying someone else's `personId` is never touched. The lock
 * provider keeps its own log.
 *
 * Not written to `purgeLog`: its nightly count is the health signal for
 * verification emails, and a manual erasure would read as a spike.
 * Free-text mentions of the name (a board note on someone else) are not
 * found by id and are left for the operator.
 */
export const purgeEmail = internalMutation({
	args: { email: v.string() },
	handler: async (context, { email }) => {
		const budget = readBudget();
		const people = unwrapLogged(
			await takeCharged(peopleByEmail(context, email), budget, "people"),
			"Purge"
		);
		const tally = { deleted: 0, stripped: 0 };
		const ids = new Set<string>(people.map((person) => person._id));
		const used = new Set<string>();
		let auth = 0;
		for (const person of people) {
			// By id, whatever address the login now carries.
			if (person.authUserId !== undefined)
				auth += await eraseLogin(context, person.authUserId);
			await erasePerson(context, { person, budget, tally, used });
		}
		const addresses = unwrapLogged(
			await addressesHeldBy(context, [...used], ids, budget),
			"Purge"
		);
		const doorRows = unwrapLogged(
			await legacyAddressRows(context, addresses, budget),
			"Purge"
		);
		for (const row of doorRows) {
			await context.db.delete(row._id);
			tally.deleted++;
		}
		for (const address of addresses)
			auth += await eraseAuthRecords(context, address);
		return {
			deleted: tally.deleted,
			stripped: tally.stripped,
			auth,
			addresses,
		};
	},
});
