// The name lookup the CLI runs before a command that takes an id: "Alan" to
// the person's id, "Quiz night" to the event's. It answers only with rows the
// caller could already list. Each table's candidates come from the same
// helpers its list query reads, behind the same permission check. A caller who
// may not list a table is refused, as the list query refuses them.
import { v } from "convex/values";
import { err, ok, type Result } from "neverthrow";

import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { requireCaller } from "../lib/authGuard.ts";
import type { AuthError } from "../lib/errors/auth.ts";
import { gatedInHandler } from "../lib/functions.ts";
import { labelOf } from "../lib/names.ts";
import { tiersFor, type SubjectOf } from "../lib/permissions.ts";
import { unwrap } from "../lib/result.ts";
import { ROLE_TIERS } from "../lib/roles.ts";
import { formerPeople, peopleByTiers } from "../people.ts";
import { requestablePerks } from "../perks.ts";

import { RESOLVE_TABLE, type ResolveTable } from "./resolveTables.ts";

/** The most matches one lookup returns. A longer list means a narrower name. */
const MAX_MATCHES = 10;

/** Hyphens and underscores read as spaces, so `Alex-Sample` finds `Alex Sample`. */
const SEPARATORS = /[-_]/g;
const RUNS_OF_SPACE = /\s+/g;

type Labelled = { id: string; label: string };

/** A row a name could mean. `exact` when its label equals the name under `normalised`. */
type Match = Labelled & { exact: boolean };

/** The rule both a label and a query go through before they are compared. */
export function normalised(text: string): string {
	return text
		.replaceAll(SEPARATORS, " ")
		.replaceAll(RUNS_OF_SPACE, " ")
		.trim()
		.toLocaleLowerCase();
}

/** Ok when the caller passes the view permission of `subject`, else the refusal. */
async function viewable(
	context: QueryCtx,
	subject: SubjectOf<"view">
): Promise<Result<boolean, AuthError>> {
	const allowed = await requireCaller(context).toBeAmong(
		tiersFor("view", subject)
	);
	return allowed.map(() => true);
}

/** The members list's rows, as listMembers reads them: every member-tier
 *  person, then former people who left a member tier or left with no tier
 *  recorded (`formerOf` unset). */
async function memberRows(context: QueryCtx): Promise<Doc<"people">[]> {
	const current = await peopleByTiers(context, ROLE_TIERS);
	const former = await formerPeople(context, [...ROLE_TIERS, undefined]);
	return [...current, ...former];
}

/** The guests list's rows, as listGuests reads them: guests, then former guests. */
async function guestRows(context: QueryCtx): Promise<Doc<"people">[]> {
	const current = await peopleByTiers(context, ["guest"]);
	const former = await formerPeople(context, ["guest"]);
	return [...current, ...former];
}

/** The people the caller may list on the Members and Guests tabs, once each.
 *  Refused only when the caller may list neither tab. */
async function peopleLabels(
	context: QueryCtx
): Promise<Result<Labelled[], AuthError>> {
	const members = await viewable(context, "Members");
	const guests = await viewable(context, "Guests");
	if (members.isErr() && guests.isErr()) return err(members.error);
	const rows = [
		...(members.isOk() ? await memberRows(context) : []),
		...(guests.isOk() ? await guestRows(context) : []),
	];
	const unique = new Map(rows.map((row) => [row._id, row]));
	return ok(
		[...unique.values()].map((row) => ({
			id: row._id,
			label: labelOf(row, row._id),
		}))
	);
}

/** The perks the caller may list, as listPerks returns them: everything for a
 *  manager; otherwise the perks still requestable, plus any expired perk the
 *  caller has an open request on. */
async function perkLabels(
	context: QueryCtx
): Promise<Result<Labelled[], AuthError>> {
	const viewer = await requireCaller(context).toBeAmong(
		tiersFor("view", "Perks")
	);
	if (viewer.isErr()) return err(viewer.error);
	const all = await context.db.query("perks").collect();
	const manager = await requireCaller(context).toBeAmong(
		tiersFor("manage", "Perks")
	);
	const perks = manager.isOk()
		? all
		: await requestablePerks(context, viewer.value._id, all, Date.now());
	return ok(
		perks.map((row) => ({ id: row._id, label: labelOf(row, row._id) }))
	);
}

/** The labels of every row of `table`, when the caller may view `subject`. */
async function labelsOfTable(
	context: QueryCtx,
	subject: SubjectOf<"view">,
	table: "events" | "tasks" | "projects"
): Promise<Result<Labelled[], AuthError>> {
	const allowed = await viewable(context, subject);
	if (allowed.isErr()) return err(allowed.error);
	const rows = await context.db.query(table).collect();
	return ok(
		rows.map((row) => ({ id: row._id, label: labelOf(row, row._id) }))
	);
}

/** Every row of a table the caller may list, with the label the app shows;
 *  the refusal when the caller may not list it. */
async function labelledRows(
	context: QueryCtx,
	table: ResolveTable
): Promise<Result<Labelled[], AuthError>> {
	switch (table) {
		case "people":
			return peopleLabels(context);
		case "perks":
			return perkLabels(context);
		// Events: any signed-in community member may list them.
		case "events":
			return labelsOfTable(context, "Events", "events");
		// Tasks: core members and board level, as the tasks list reads them.
		case "tasks":
			return labelsOfTable(context, "Tasks", "tasks");
		// Projects: the same permission as tasks, as the projects list reads them.
		case "projects":
			return labelsOfTable(context, "Tasks", "projects");
	}
}

/** Case-insensitive, normalised matches: exact label first, then labels that
 *  contain the name, at most MAX_MATCHES. A blank name matches nothing. */
function matchesFor(rows: Labelled[], name: string): Match[] {
	const wanted = normalised(name);
	if (wanted === "") return [];
	const exact = rows.filter((row) => normalised(row.label) === wanted);
	const partial = rows.filter(
		(row) => !exact.includes(row) && normalised(row.label).includes(wanted)
	);
	return [
		...exact.map((row) => ({ ...row, exact: true })),
		...partial.map((row) => ({ ...row, exact: false })),
	].slice(0, MAX_MATCHES);
}

export const resolve = gatedInHandler
	.viaCli({
		command: "_cli.resolve",
		describe:
			"Find the ids of people, events, perks, tasks or projects by name. Returns up to 10 matches, exact name first.",
		whenToUse:
			"Use when a command needs an id and you have only a name, such as 'Alan' or 'Quiz night'. Ask the board member which match they mean when there is more than one.",
	})
	.asQuery({
		args: {
			table: RESOLVE_TABLE,
			name: v.string(),
		},
		returns: v.object({
			matches: v.array(
				v.object({
					id: v.string(),
					label: v.string(),
					exact: v.boolean(),
				})
			),
		}),
		handler: async (context, { table, name }) => {
			const rows = unwrap(await labelledRows(context, table));
			// An id given in place of a name resolves to its row, whatever the id's length.
			const id = context.db.normalizeId(table, name.trim());
			if (id !== null)
				return {
					matches: rows
						.filter((row) => row.id === id)
						.map((row) => ({ ...row, exact: true })),
				};
			return { matches: matchesFor(rows, name) };
		},
	});
