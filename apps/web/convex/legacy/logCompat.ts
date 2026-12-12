/* oxlint-disable max-lines -- one cohesive compat module: every old log read, kept together so one registry item retires them */
import { paginationOptsValidator, type PaginationResult } from "convex/server";
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { ActivityDetails } from "../lib/activity/details.ts";
import {
	attemptView,
	DOOR_KIND,
	type DoorAttemptView,
} from "../lib/activity/doorDetail.ts";
import { entityKey, subjectOf } from "../lib/activity/entry.ts";
import type { ActivityKind } from "../lib/activity/kinds.ts";
import { filterSpan, mergeNewest, readSources } from "../lib/activity/read.ts";
import { DOOR_LOG_PAGE_SIZE, LOG_HEAD_MAX } from "../lib/constants.ts";
import { personForCurrentUser } from "../lib/currentPerson.ts";
import { can, gatedInHandler } from "../lib/functions.ts";
import { displayName, nameOf } from "../lib/names.ts";
import type { PerkRequestStatus } from "../lib/perks.ts";
import { readOnce, type Readers } from "../lib/readOnce.ts";

// Compat for app builds that loaded before the activity log. The names, args
// and return shapes are the old ones; the rows come from `activityLog`.
// See `legacy/registry.ts` for when this goes.

/** The `HistoryEntry` types of the old history, copied from the retired `convex/history/types.ts`
 *  so the old builds get the same wire shape. */

/** A `personEvents` row as the history returns it: every stored field, plus
 *  its actor's name once joined. */
type PersonEventEntry = Doc<"personEvents"> & { actorName?: string };

/** A perk request made or moved to a status, from a `perk` event. */
type PerkEntry = {
	kind: "perk";
	_id: string;
	at: number;
	event: PerkRequestStatus;
	perkRequestId?: Id<"perkRequests">;
	perkId?: Id<"perks">;
	perkTitle?: string;
	partner?: string;
	actorId?: Id<"people">;
	actorName?: string;
};

/** A door the person unlocked or locked from the app, from the door log. */
type DoorActionEntry = {
	kind: "door_action";
	_id: string;
	at: number;
	action: Extract<Doc<"doorLog">["operation"], "unlock" | "lock">;
	slot: Doc<"doorLog">["slot"];
	outcome: Doc<"doorLog">["outcome"];
	detail?: string;
	actorId?: Id<"people">;
	actorName?: string;
};

type HistoryEntry =
	| ({
			kind: Exclude<Doc<"personEvents">["kind"], "perk">;
	  } & PersonEventEntry)
	| PerkEntry
	| DoorActionEntry;

/** The old `LogRow` of `doorLog.ts`: a door row with its actor's name. */
export type LogRow = Doc<"doorLog"> & { actorName: string | undefined };

type ActivityRow = Doc<"activityLog">;
type DoorOperation = Doc<"doorLog">["operation"];

/** How many of a person's newest rows the history reads (the old events cap). */
const EVENT_LIMIT = 200;
/** How many of a person's newest door rows the history reads (the old door cap). */
const DOOR_ACTION_LIMIT = 100;

/** Writes the line the registry's exit check counts (`legacy/registry.ts`). */
function calledLegacy(name: string): void {
	// oxlint-disable-next-line eslint/no-console -- the exit check counts this line in the Convex logs
	console.log(`legacy endpoint called: ${name}`);
}

/** The door operation an activity kind was written from, or undefined. */
/** The door operation each door kind is written from, read off `DOOR_KIND`. */
const OPERATION_OF_KIND: ReadonlyMap<ActivityKind, DoorOperation> = new Map(
	(Object.entries(DOOR_KIND) as [DoorOperation, ActivityKind][]).map(
		([operation, kind]) => [kind, operation]
	)
);

function operationOf(kind: ActivityKind): DoorOperation | undefined {
	return OPERATION_OF_KIND.get(kind);
}

const DOOR_LOG_KINDS: readonly ActivityKind[] = Object.values(DOOR_KIND);

/** The newest `limit` rows of each door-log kind at `at >= low`, merged newest
 *  first. Read per kind so a `door.override` row cannot take a slot in the
 *  count: the newest `limit` door-log rows are always among these. */
async function doorLogRowsFrom(
	context: QueryCtx,
	low: number,
	limit: number
): Promise<ActivityRow[]> {
	const lists = await Promise.all(
		DOOR_LOG_KINDS.map((kind) =>
			context.db
				.query("activityLog")
				.withIndex("by_kind_and_at", (range) =>
					range.eq("kind", kind).gte("at", low)
				)
				.order("desc")
				.take(limit)
		)
	);
	return mergeNewest(lists).slice(0, limit);
}

/** The id an entity or related key names, when it names a row of `table`. */
function referenceId<Name extends "perkRequests" | "perks">(
	context: QueryCtx,
	key: string | undefined,
	table: Name
): Id<Name> | null {
	const parsed = key === undefined ? null : subjectOf(key);
	if (parsed === null || parsed.table !== table) return null;
	return context.db.normalizeId(table, parsed.id);
}

type EventBase = {
	_id: Id<"personEvents">;
	_creationTime: number;
	personId: Id<"people">;
	at: number;
	actorId?: Id<"people">;
};

type EventBuilder = (
	details: ActivityDetails,
	base: EventBase
) => HistoryEntry | null;

/** The old person-event kinds, keyed by activity kind. Each builder returns
 *  its old entry when the row's details have the shape it expects. */
const PERSON_EVENTS: Partial<Record<ActivityKind, EventBuilder>> = {
	"person.transition": (details, base) =>
		details.type === "transition"
			? {
					kind: "transition",
					...base,
					event: details.event,
					...(details.from !== undefined && { from: details.from }),
					...(details.to !== undefined && { to: details.to }),
				}
			: null,
	// A row with neither value is a name-only change the old renderer would
	// show as "empty → empty", so it is dropped rather than shown.
	"person.field_edit": (details, base) =>
		details.type === "fieldEdit" &&
		(details.before !== undefined || details.after !== undefined)
			? {
					kind: "field_edit",
					...base,
					field: details.field,
					...(details.before !== undefined && {
						before: details.before,
					}),
					...(details.after !== undefined && {
						after: details.after,
					}),
				}
			: null,
	"person.board_task": (details, base) =>
		details.type === "step"
			? { kind: "board_task", ...base, meta: details.stepId }
			: null,
	"person.step": (details, base) =>
		details.type === "step"
			? { kind: "step", ...base, meta: details.stepId }
			: null,
	"person.email": (details, base) =>
		details.type === "email"
			? { kind: "email", ...base, meta: details.template }
			: null,
	"person.merge": (details, base) =>
		details.type === "merge"
			? {
					kind: "merge",
					...base,
					meta:
						details.droppedEmail === undefined
							? {}
							: { droppedEmail: details.droppedEmail },
				}
			: null,
	"person.wifi_open": (_details, base) => ({ kind: "wifi", ...base }),
	"door.override": (details, base) =>
		details.type === "doorOverride"
			? { kind: "door", ...base, after: details.state }
			: null,
};

function personEvent(row: ActivityRow): HistoryEntry | null {
	const build = PERSON_EVENTS[row.kind];
	const { personId } = row;
	if (build === undefined || personId === undefined) return null;
	return build(row.details, {
		// The old `personEvents` id type; an activity row id is the same kind of key.
		_id: row._id as string as Id<"personEvents">,
		_creationTime: row._creationTime,
		personId,
		at: row.at,
		...(row.actorId !== undefined && { actorId: row.actorId }),
	});
}

function doorActionEntry(
	row: ActivityRow,
	action: "unlock" | "lock"
): DoorActionEntry | null {
	const { details, slot, outcome } = row;
	if (details.type !== "door" || slot === undefined || outcome === undefined)
		return null;
	return {
		kind: "door_action",
		_id: row._id,
		at: row.at,
		action,
		slot,
		outcome,
		...(details.detail !== undefined && { detail: details.detail }),
		...(row.actorId !== undefined && { actorId: row.actorId }),
	};
}

async function perkEntry(
	context: QueryCtx,
	readers: Readers,
	row: ActivityRow
): Promise<PerkEntry | null> {
	const { details } = row;
	if (details.type !== "perkRequest") return null;
	const perkRequestId = referenceId(context, row.entity, "perkRequests");
	const perkId = referenceId(context, row.related, "perks");
	const perk = perkId === null ? null : await readers.perk(perkId);
	return {
		kind: "perk",
		_id: row._id,
		at: row.at,
		event: details.status,
		...(perkRequestId !== null && { perkRequestId }),
		...(perkId !== null && { perkId }),
		...(perk?.title !== undefined && { perkTitle: perk.title }),
		...(perk?.partner !== undefined && { partner: perk.partner }),
		...(row.actorId !== undefined && { actorId: row.actorId }),
	};
}

async function historyEntry(
	context: QueryCtx,
	readers: Readers,
	row: ActivityRow
): Promise<HistoryEntry | null> {
	if (row.kind.startsWith("perkRequest."))
		return perkEntry(context, readers, row);
	const operation = operationOf(row.kind);
	if (operation === "unlock" || operation === "lock")
		return doorActionEntry(row, operation);
	return personEvent(row);
}

/** The old history: the rows merged newest first, each with its actor's name. */
async function historyOf(
	context: QueryCtx,
	lists: ActivityRow[][]
): Promise<HistoryEntry[]> {
	const readers = readOnce(context);
	const entries = await Promise.all(
		mergeNewest(lists).map(async (row) => {
			const entry = await historyEntry(context, readers, row);
			if (entry === null) return null;
			const actorName = await nameOf(readers, row.actorId);
			return { ...entry, ...(actorName !== undefined && { actorName }) };
		})
	);
	return entries.filter((entry) => entry !== null);
}

type DoorDetails = Extract<ActivityDetails, { type: "door" }>;

/** The optional fields an old door row kept when they were set: its
 *  identity fields, then the attempt's timings. */
function keptDoorFields(row: ActivityRow, details: DoorDetails) {
	return {
		...(row.personId !== undefined && { personId: row.personId }),
		...(details.detail !== undefined && { detail: details.detail }),
		...(row.actorId !== undefined && { actorId: row.actorId }),
		...(row.slot !== undefined && { slot: row.slot }),
		...(details.durationMs !== undefined && {
			durationMs: details.durationMs,
		}),
		...(details.actuation !== undefined && {
			actuation: details.actuation,
		}),
		...(details.requestedAt !== undefined && {
			requestedAt: details.requestedAt,
		}),
		...(details.actuatedAt !== undefined && {
			actuatedAt: details.actuatedAt,
		}),
	};
}

/** The person's name and email as the old door row showed them: from the
 *  person, or the row's own email when no person resolves. */
async function namesOf(readers: Readers, row: ActivityRow) {
	const person =
		row.personId === undefined ? null : await readers.person(row.personId);
	return {
		email: person?.email ?? row.email ?? "",
		name: person ? displayName(person) : (row.email ?? ""),
		actorName: await nameOf(readers, row.actorId),
	};
}

/** The old door log row for a door row, with the names joined in. */
async function doorLogRow(
	readers: Readers,
	row: ActivityRow
): Promise<LogRow | null> {
	const operation = operationOf(row.kind);
	const { details, outcome } = row;
	if (
		operation === undefined ||
		details.type !== "door" ||
		outcome === undefined
	)
		return null;
	return {
		_id: row._id as string as Id<"doorLog">,
		_creationTime: row._creationTime,
		at: row.at,
		operation,
		trigger: details.trigger,
		lockNames: details.lockNames,
		outcome,
		...keptDoorFields(row, details),
		...(await namesOf(readers, row)),
	};
}

async function doorLogRows(
	context: QueryCtx,
	rows: ActivityRow[]
): Promise<LogRow[]> {
	const readers = readOnce(context);
	const logRows = await Promise.all(
		rows.map((row) => doorLogRow(readers, row))
	);
	return logRows.filter((row) => row !== null);
}

/** Old door attempt view, from an activity row's door details. */
function attemptOf(details: ActivityDetails): DoorAttemptView | null {
	return details.type === "door" ? attemptView(details) : null;
}

/** The activity kinds the old personEvents history held, and the perk kinds
 *  it held as `perk` rows. Each is read on its own index, so a busy door user's
 *  rows never push these out. */
const PERSON_EVENT_KINDS = [
	"person.transition",
	"person.field_edit",
	"person.board_task",
	"person.step",
	"person.email",
	"person.merge",
	"person.wifi_open",
	"door.override",
	"perkRequest.requested",
	"perkRequest.status",
] as const;

/** The door kinds the old history held as door actions. */
const DOOR_ACTION_KINDS = [DOOR_KIND.unlock, DOOR_KIND.lock] as const;

/** One kind's newest `limit` rows for a person, newest first. */
async function kindRows(
	context: QueryCtx,
	personId: Id<"people">,
	kind: ActivityKind,
	limit: number
): Promise<ActivityRow[]> {
	return context.db
		.query("activityLog")
		.withIndex("by_personId_and_kind_and_at", (range) =>
			range.eq("personId", personId).eq("kind", kind)
		)
		.order("desc")
		.take(limit);
}

/** A person's history, newest first, as the old `personEvents.listForPerson`
 *  returned it. Board-only, as before. */
export const listForPerson = can("view")
	.the("Members")
	.asQuery({
		args: { personId: v.id("people") },
		handler: async (context, { personId }): Promise<HistoryEntry[]> => {
			calledLegacy("personEvents.listForPerson");
			const lists = await Promise.all([
				...PERSON_EVENT_KINDS.map((kind) =>
					kindRows(context, personId, kind, EVENT_LIMIT)
				),
				...DOOR_ACTION_KINDS.map((kind) =>
					kindRows(context, personId, kind, DOOR_ACTION_LIMIT)
				),
			]);
			return historyOf(context, lists);
		},
	});

/** One perk request's history, newest first, as the old
 *  `perkRequests.perkRequestHistory` returned it. */
export const perkRequestHistory = can("manage")
	.the("Perks")
	.asQuery({
		args: { requestId: v.id("perkRequests") },
		handler: async (context, { requestId }): Promise<HistoryEntry[]> => {
			calledLegacy("perkRequests.perkRequestHistory");
			const lists = await readSources(
				context,
				{ entity: entityKey("perkRequests", requestId) },
				filterSpan({}),
				EVENT_LIMIT
			);
			return historyOf(context, lists);
		},
	});

/** The `at` of the DOOR_LOG_PAGE_SIZE-th newest door row, or null when the log fits one page. */
export const firstPageFloor = can("manage")
	.the("Space")
	.asQuery({
		args: {},
		handler: async (context): Promise<{ since: number | null }> => {
			calledLegacy("doorLog.firstPageFloor");
			const rows = await doorLogRowsFrom(
				context,
				0,
				DOOR_LOG_PAGE_SIZE + 1
			);
			const floor =
				rows.length > DOOR_LOG_PAGE_SIZE
					? rows[DOOR_LOG_PAGE_SIZE - 1]
					: undefined;
			return { since: floor ? floor.at : null };
		},
	});

/** Every door row with `at >= since` (all rows when null), newest first. */
export const listSince = can("manage")
	.the("Space")
	.asQuery({
		args: { since: v.union(v.number(), v.null()) },
		handler: async (context, { since }): Promise<LogRow[]> => {
			calledLegacy("doorLog.listSince");
			const rows = await doorLogRowsFrom(
				context,
				since ?? 0,
				LOG_HEAD_MAX
			);
			return doorLogRows(context, rows);
		},
	});

/** One chunk of door rows with `at < before`, newest first. A page can hold
 *  fewer than `numItems` rows, since a `door.override` row in the door module
 *  is dropped after the read. */
export const listBefore = can("manage")
	.the("Space")
	.asQuery({
		args: { before: v.number(), paginationOpts: paginationOptsValidator },
		handler: async (
			context,
			{ before, paginationOpts }
		): Promise<PaginationResult<LogRow>> => {
			calledLegacy("doorLog.listBefore");
			const result = await context.db
				.query("activityLog")
				.withIndex("by_module_and_at", (range) =>
					range.eq("module", "door").lt("at", before)
				)
				.order("desc")
				.paginate(paginationOpts);
			return {
				...result,
				page: await doorLogRows(context, result.page),
			};
		},
	});

/** An activity row's attempt, when the caller owns the row. */
async function activityAttempt(
	context: QueryCtx,
	personId: Id<"people">,
	id: Id<"activityLog">
): Promise<DoorAttemptView | null> {
	const row = await context.db.get(id);
	if (row?.personId !== personId) return null;
	return attemptOf(row.details);
}

/** A `doorLog` row's attempt, for an id queued before the move. */
async function legacyAttempt(
	context: QueryCtx,
	personId: Id<"people">,
	id: Id<"doorLog">
): Promise<DoorAttemptView | null> {
	const row = await context.db.get(id);
	if (row?.personId !== personId) return null;
	return attemptView(row);
}

/**
 * The caller's own app door attempt, live, for the Doors card, as the old
 * `doorLog.attempt` returned it. Takes an activity row id (what new attempts
 * return) or a `doorLog` id queued before the move. Null, never an error, for
 * a row that is not the caller's or holds no attempt, so the query cannot be
 * used to probe for row ids. It does not check `doorOpensFor`: someone whose
 * access lapses mid-attempt still sees how their own attempt ended. The board's
 * log queries stay board-only.
 */
export const attempt = gatedInHandler.asQuery({
	args: { id: v.union(v.id("doorLog"), v.id("activityLog")) },
	handler: async (context, { id }): Promise<DoorAttemptView | null> => {
		calledLegacy("doorLog.attempt");
		const person = await personForCurrentUser(context);
		if (!person) return null;
		const activityId = context.db.normalizeId("activityLog", id);
		if (activityId !== null)
			return activityAttempt(context, person._id, activityId);
		const doorId = context.db.normalizeId("doorLog", id);
		return doorId === null
			? null
			: legacyAttempt(context, person._id, doorId);
	},
});
