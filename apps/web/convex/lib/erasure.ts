import { err, ok, type Result } from "neverthrow";

import type { Doc, TableNames } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

import { normalizeEmail, peopleByEmail } from "./emailAddress.ts";
import type { PeopleError } from "./errors/people.ts";
import { type Naming, type ReadBudget, takeCharged } from "./peopleRefs.ts";

/** The field that names a table's owner, when it is not `personId`. A CLI
 *  approval is its requester's, so erasure deletes it like any owned row. */
const OWNER_FIELD: Partial<Record<TableNames, string>> = {
	cliApprovals: "requesterPersonId",
	cliLogins: "approvedBy",
};

/** True when `doc` is the person's own record (their id is in its owner field). */
export function ownedBy(
	table: TableNames,
	doc: object,
	personId: string
): boolean {
	const field = OWNER_FIELD[table] ?? "personId";
	return (doc as Record<string, unknown>)[field] === personId;
}

/** True for a chat suggestion that holds the person's words or name: taking out
 *  their id alone would leave both. */
function quotesPerson(
	table: TableNames,
	doc: object,
	personId: string
): boolean {
	if (table !== "chatSuggestions") return false;
	const { citedMessages, payload } = doc as Doc<"chatSuggestions">;
	return (
		citedMessages.some(({ senderId }) => senderId === personId) ||
		(payload.kind === "congrats" && payload.congrats.founderId === personId)
	);
}

/** True when erasing the person deletes the whole document. */
export function goesWithPerson(
	table: TableNames,
	doc: object,
	personId: string
): boolean {
	return ownedBy(table, doc, personId) || quotesPerson(table, doc, personId);
}

/**
 * The row as erasure leaves it when the person made it: an activity row keeps
 * its entry, with its actor now unknown. Any other row is returned as given.
 */
export function unknownActor<Value extends object>(
	table: string,
	fields: object,
	value: Value,
	personId: string
): Value {
	const { actorId } = fields as Partial<Doc<"activityLog">>;
	if (table !== "activityLog" || actorId !== personId) return value;
	const kept = { ...value, actor: "unknown" as const } as Value &
		Partial<Doc<"activityLog">>;
	// The CLI session id and hostname name the person's machine, so they go too.
	delete kept.cliHostname;
	delete kept.sessionId;
	return kept;
}

/**
 * Every address `person` has used, read from what the walk found before
 * anything is deleted: the current one, both sides of each email change in
 * their own history.
 */
export function addressesOf(
	person: Doc<"people">,
	documents: Naming[]
): string[] {
	const found: unknown[] = [person.email];
	for (const { table, doc } of documents) {
		if (!ownedBy(table, doc, person._id)) continue;
		if (table === "personEvents") {
			const personEvent = doc as unknown as Doc<"personEvents">;
			if (
				personEvent.kind === "field_edit" &&
				personEvent.field === "email"
			)
				found.push(personEvent.before, personEvent.after);
		}
		if (table === "activityLog") {
			const row = doc as unknown as Doc<"activityLog">;
			if (
				row.kind === "person.field_edit" &&
				row.details.type === "fieldEdit" &&
				row.details.field === "email"
			)
				found.push(row.details.before, row.details.after);
		}
	}
	return [
		...new Set(
			found
				.filter(
					(address): address is string => typeof address === "string"
				)
				.map((address) => normalizeEmail(address))
		),
	];
}

/**
 * Of `addresses`, the ones no one outside `ids` holds now: sign-in records and
 * address-only door rows under an address someone else took over may be
 * theirs, so they are left alone.
 */
export async function addressesHeldBy(
	context: QueryCtx,
	addresses: string[],
	ids: Set<string>,
	budget: ReadBudget
): Promise<Result<string[], PeopleError>> {
	const own = [];
	for (const address of addresses) {
		const holders = await takeCharged(
			peopleByEmail(context, address),
			budget,
			"people"
		);
		if (holders.isErr()) return err(holders.error);
		if (holders.value.every((holder) => ids.has(holder._id)))
			own.push(address);
	}
	return ok(own);
}

/** A row that carries only an address: a door-log row, or an activity-log
 *  row, written before `personId` was stored. */
export type LegacyAddressRow = Doc<"doorLog"> | Doc<"activityLog">;

/**
 * Rows written before `personId` was stored, found by address: the door log,
 * and the activity log. A row that carries a `personId` is never one of these:
 * the walk finds the person's own by id, and one naming anybody else is theirs.
 */
export async function legacyAddressRows(
	context: QueryCtx,
	addresses: string[],
	budget: ReadBudget
): Promise<Result<LegacyAddressRow[], PeopleError>> {
	const rows: LegacyAddressRow[] = [];
	for (const address of addresses) {
		const found = await takeCharged(
			context.db
				.query("doorLog")
				.withIndex("by_email", (range) => range.eq("email", address)),
			budget,
			"doorLog"
		);
		if (found.isErr()) return err(found.error);
		rows.push(...found.value.filter((row) => row.personId === undefined));
		const activity = await takeCharged(
			context.db
				.query("activityLog")
				.withIndex("by_email", (range) => range.eq("email", address)),
			budget,
			"activityLog"
		);
		if (activity.isErr()) return err(activity.error);
		rows.push(
			...activity.value.filter((row) => row.personId === undefined)
		);
	}
	return ok(rows);
}
