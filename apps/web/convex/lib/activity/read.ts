import type { OrderedQuery, Query, QueryInitializer } from "convex/server";
import { v, type Infer } from "convex/values";

import type { DataModel, Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { nameOf } from "../names.ts";
import { readOnce } from "../readOnce.ts";

import { subjectOf, type EntityTable } from "./entry.ts";
import { activityModule } from "./kinds.ts";

/** Rows per subject (a person's or an entity's history), newest first. */
export const SUBJECT_LIMIT = 200;

/** `actor` and `person` arrive as strings and are checked by `resolveFilter`:
 *  a client's id is never trusted to be a valid `people` id. */
export const logFilter = v.object({
	module: v.optional(activityModule),
	entity: v.optional(v.string()),
	actor: v.optional(v.string()),
	person: v.optional(v.string()),
	from: v.optional(v.number()),
	to: v.optional(v.number()),
});
export type LogFilter = Infer<typeof logFilter>;

/** A filter whose people ids have been checked by `resolveFilter`. */
export type IdFilter = Omit<LogFilter, "actor" | "person"> & {
	actor?: Id<"people">;
	person?: Id<"people">;
};

/** A people id from a request, or null when it names no person. A malformed
 *  id matches no row, so the read answers empty rather than throwing. */
export function personIdOf(context: QueryCtx, id: string): Id<"people"> | null {
	return context.db.normalizeId("people", id);
}

/** The filter with its people ids checked, or null when one is malformed. */
export function resolveFilter(
	context: QueryCtx,
	filter: LogFilter
): IdFilter | null {
	const actor =
		filter.actor === undefined
			? undefined
			: personIdOf(context, filter.actor);
	const person =
		filter.person === undefined
			? undefined
			: personIdOf(context, filter.person);
	if (actor === null || person === null) return null;
	// oxlint-disable-next-line no-unused-vars -- the string ids are replaced by the checked ones
	const { actor: _actor, person: _person, ...rest } = filter;
	return {
		...rest,
		...(actor !== undefined && { actor }),
		...(person !== undefined && { person }),
	};
}

/** The side of one person a row is on: `about` names them as its subject
 *  (`personId`), `by` names them as its actor (`actorId`). A row can be both. */
export type SubjectSide = "about" | "by";

/** A person's history: one side, or both merged. */
export type PersonSide = SubjectSide | "both";

/** A row as a client reads it: `searchText` is for the search index only. */
export type LogEntry = Omit<Doc<"activityLog">, "searchText"> & {
	actorName?: string;
	personName?: string;
	subject?: { table: EntityTable; id: string; exists: boolean };
	/** Set on a person's history: the sides the row is on for that person. */
	sides?: SubjectSide[];
};

type ActivityTable = DataModel["activityLog"];
type ActivityRow = Doc<"activityLog">;

/** Rows with `at` in `[low, high)`, or the rows tied at `at` that sort below
 *  `created` (the keyset continuation of a page cut mid-tie). */
export type Plan =
	| { kind: "span"; low: number; high: number }
	| { kind: "tie"; at: number; created: number };

/** The filter fields one index already pins, so the query need not re-check them. */
type Indexed = { module?: true; actor?: true; person?: true };

/** One index read for a plan: its rows, newest first. */
type Source = (plan: Plan) => OrderedQuery<ActivityTable>;

const NO_INDEXED_FIELDS: Indexed = {};

/** Chooses one index of the log and its range for a plan. */
type IndexPick = (
	log: QueryInitializer<ActivityTable>,
	plan: Plan
) => Query<ActivityTable>;

/** The span of `at` the filter allows, optionally narrowed further. */
export function filterSpan(
	filter: IdFilter,
	bound: { gte?: number; lt?: number } = {}
): Plan {
	return {
		kind: "span",
		low: Math.max(filter.from ?? 0, bound.gte ?? 0),
		high: Math.min(
			filter.to ?? Number.MAX_SAFE_INTEGER,
			bound.lt ?? Number.MAX_SAFE_INTEGER
		),
	};
}

/**
 * Ends an index range with the plan's `at` condition. `pinned` is the range
 * after the index's leading equality fields. A span is `at` in `[low, high)`;
 * a tie is `at` equal to the cursor's and `_creationTime` below its creation
 * time. The keyset relies on `_creationTime` being unique per table.
 */
function atRange<Range>(
	plan: Plan,
	pinned: {
		gte: (
			field: "at",
			value: number
		) => { lt: (field: "at", value: number) => Range };
		eq: (
			field: "at",
			value: number
		) => { lt: (field: "_creationTime", value: number) => Range };
	}
): Range {
	return plan.kind === "span"
		? pinned.gte("at", plan.low).lt("at", plan.high)
		: pinned.eq("at", plan.at).lt("_creationTime", plan.created);
}

/**
 * Applies the filter fields the chosen index does not pin. `.filter` is used
 * only for the rarer combinations (an entity with actor or person, or a module
 * with the other person field), each narrowed inside an index range already.
 * Actor with person has its own compound index, so nothing is left to filter.
 */
function narrow(
	query: OrderedQuery<ActivityTable>,
	filter: IdFilter,
	indexed: Indexed
): OrderedQuery<ActivityTable> {
	const module = indexed.module ? undefined : filter.module;
	const actor = indexed.actor ? undefined : filter.actor;
	const person = indexed.person ? undefined : filter.person;
	if (module === undefined && actor === undefined && person === undefined)
		return query;
	return query.filter((clause) =>
		clause.and(
			module === undefined
				? true
				: clause.eq(clause.field("module"), module),
			actor === undefined
				? true
				: clause.eq(clause.field("actorId"), actor),
			person === undefined
				? true
				: clause.eq(clause.field("personId"), person)
		)
	);
}

/**
 * The index reads for a filter, one per index: an entity filter reads both
 * `by_entity_and_at` and `by_related_and_at`; otherwise one index is chosen
 * from the filter fields (module with actor or person, then actor, person,
 * module, and finally `by_at`).
 */
function sourcesOf(context: QueryCtx, filter: IdFilter): Source[] {
	const { entity } = filter;
	if (entity !== undefined) return entitySources(context, filter, entity);
	return [peopleOrModuleSource(context, filter)];
}

/**
 * One index read: `pick` chooses the index and its range for the plan, and
 * `indexed` names the filter fields that index pins.
 */
function indexRead(
	context: QueryCtx,
	filter: IdFilter,
	indexed: Indexed,
	pick: IndexPick
): Source {
	return (plan) =>
		narrow(
			pick(context.db.query("activityLog"), plan).order("desc"),
			filter,
			indexed
		);
}

/** The index read for a filter with no entity: people and module fields. */
function peopleOrModuleSource(context: QueryCtx, filter: IdFilter): Source {
	const { module, actor, person } = filter;
	if (module !== undefined && actor !== undefined)
		return indexRead(
			context,
			filter,
			{ module: true, actor: true },
			(log, plan) =>
				log.withIndex("by_module_and_actorId_and_at", (range) =>
					atRange(
						plan,
						range.eq("module", module).eq("actorId", actor)
					)
				)
		);
	if (module !== undefined && person !== undefined)
		return indexRead(
			context,
			filter,
			{ module: true, person: true },
			(log, plan) =>
				log.withIndex("by_module_and_personId_and_at", (range) =>
					atRange(
						plan,
						range.eq("module", module).eq("personId", person)
					)
				)
		);
	if (actor !== undefined && person !== undefined)
		return indexRead(
			context,
			filter,
			{ actor: true, person: true },
			(log, plan) =>
				log.withIndex("by_actorId_and_personId_and_at", (range) =>
					atRange(
						plan,
						range.eq("actorId", actor).eq("personId", person)
					)
				)
		);
	if (actor !== undefined)
		return indexRead(context, filter, { actor: true }, (log, plan) =>
			log.withIndex("by_actorId_and_at", (range) =>
				atRange(plan, range.eq("actorId", actor))
			)
		);
	if (person !== undefined)
		return indexRead(context, filter, { person: true }, (log, plan) =>
			log.withIndex("by_personId_and_at", (range) =>
				atRange(plan, range.eq("personId", person))
			)
		);
	if (module !== undefined)
		return indexRead(context, filter, { module: true }, (log, plan) =>
			log.withIndex("by_module_and_at", (range) =>
				atRange(plan, range.eq("module", module))
			)
		);
	return indexRead(context, filter, NO_INDEXED_FIELDS, (log, plan) =>
		log.withIndex("by_at", (range) => atRange(plan, range))
	);
}

/** An entity's rows: those about it, and those that name it as related. */
function entitySources(
	context: QueryCtx,
	filter: IdFilter,
	entity: string
): Source[] {
	return [
		indexRead(context, filter, NO_INDEXED_FIELDS, (log, plan) =>
			log.withIndex("by_entity_and_at", (range) =>
				atRange(plan, range.eq("entity", entity))
			)
		),
		indexRead(context, filter, NO_INDEXED_FIELDS, (log, plan) =>
			log.withIndex("by_related_and_at", (range) =>
				atRange(plan, range.eq("related", entity))
			)
		),
	];
}

/** Each index's newest `limit` rows for the plan, one list per index. */
export async function readSources(
	context: QueryCtx,
	filter: IdFilter,
	plan: Plan,
	limit: number
): Promise<ActivityRow[][]> {
	return Promise.all(
		sourcesOf(context, filter).map((source) => source(plan).take(limit))
	);
}

/** The rows of several lists, one per row, newest first; a row in two lists once. */
export function mergeNewest(lists: ActivityRow[][]): ActivityRow[] {
	const byId = new Map<Id<"activityLog">, ActivityRow>();
	for (const list of lists) for (const row of list) byId.set(row._id, row);
	return [...byId.values()].toSorted(
		(first, second) =>
			second.at - first.at || second._creationTime - first._creationTime
	);
}

/** A keyset cursor: the `at` and `_creationTime` of the last row a page returned.
 *  `decodeCursor`'s regex reads this exact JSON shape. */
export function encodeCursor(row: ActivityRow): string {
	return JSON.stringify({ at: row.at, ct: row._creationTime });
}

const NUMBER = String.raw`(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)`;
const CURSOR_SHAPE = new RegExp(
	String.raw`^\{"at":${NUMBER},"ct":${NUMBER}\}$`
);

/** What a list call's cursor asks for: `start` for none, `fromCursor` for the tie
 *  that continues a page, `malformed` for a string `encodeCursor` never wrote. */
export type Cursor =
	| { status: "start" }
	| { status: "fromCursor"; tie: Extract<Plan, { kind: "tie" }> }
	| { status: "malformed" };

/** Reads a cursor without throwing. */
export function decodeCursor(cursor: string | null): Cursor {
	if (cursor === null) return { status: "start" };
	const match = CURSOR_SHAPE.exec(cursor);
	if (match === null) return { status: "malformed" };
	const at = Number(match[1]);
	const created = Number(match[2]);
	if (!Number.isFinite(at) || !Number.isFinite(created))
		return { status: "malformed" };
	return { status: "fromCursor", tie: { kind: "tie", at, created } };
}

/** Actor and person names (read once per person) and whether the subject
 *  still exists, so the view can show a deleted subject as plain text.
 *  Cost: one `db.get` per distinct subject entity in the page. Accepted: the
 *  log is board-only and every read is bounded by LOG_HEAD_MAX or a page. */
export async function joinEntries(
	context: QueryCtx,
	rows: ActivityRow[]
): Promise<LogEntry[]> {
	const readers = readOnce(context);
	const existence = new Map<string, Promise<boolean>>();
	return Promise.all(
		rows.map(async (stored) => {
			// oxlint-disable-next-line no-unused-vars -- the search text never reaches a client
			const { searchText: _searchText, ...row } = stored;
			const actorName = await nameOf(readers, row.actorId);
			const personName = await nameOf(readers, row.personId);
			const parsed =
				row.entity === undefined ? null : subjectOf(row.entity);
			const subject =
				parsed && row.entity !== undefined
					? {
							...parsed,
							exists: await cachedExists(
								context,
								existence,
								row.entity,
								parsed
							),
						}
					: undefined;
			return {
				...row,
				...(actorName !== undefined && { actorName }),
				...(personName !== undefined && { personName }),
				...(subject !== undefined && { subject }),
			};
		})
	);
}

/** Whether an entity row still exists, read once per key within a join. */
function cachedExists(
	context: QueryCtx,
	cache: Map<string, Promise<boolean>>,
	key: string,
	parsed: { table: EntityTable; id: string }
): Promise<boolean> {
	const hit = cache.get(key);
	if (hit !== undefined) return hit;
	const pending = (async () => {
		const id = context.db.normalizeId(parsed.table, parsed.id);
		return id !== null && (await context.db.get(id)) !== null;
	})();
	cache.set(key, pending);
	return pending;
}
