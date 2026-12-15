import { paginationOptsValidator, type PaginationResult } from "convex/server";
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import type { ActivityDetails } from "./lib/activity/details.ts";
import {
	attemptView,
	type DoorAttemptView,
} from "./lib/activity/doorDetail.ts";
import { subjectOf } from "./lib/activity/entry.ts";
import {
	activityModule,
	activityPage,
	pageAgrees,
} from "./lib/activity/kinds.ts";
import {
	decodeCursor,
	encodeCursor,
	filterSpan,
	joinEntries,
	logFilter,
	mergeNewest,
	personIdOf,
	readSources,
	resolveFilter,
	SUBJECT_LIMIT,
	type IdFilter,
	type LogEntry,
	type PersonSide,
	type SubjectSide,
} from "./lib/activity/read.ts";
import { LOG_HEAD_MAX, LOG_PAGE_SIZE } from "./lib/constants.ts";
import { personForCurrentUser } from "./lib/currentPerson.ts";
import { can, gatedInHandler } from "./lib/functions.ts";

/** An entity filter is either absent or a well-formed `<table>:<id>` key. */
function knownEntity(filter: IdFilter): boolean {
	return filter.entity === undefined || subjectOf(filter.entity) !== null;
}

const subjectArgument = v.union(
	v.object({
		person: v.string(),
		side: v.union(v.literal("about"), v.literal("by"), v.literal("both")),
	}),
	v.object({ entity: v.string() })
);

/** The `at` of the LOG_PAGE_SIZE-th newest row, or null when one page holds the whole log. */
export const firstPageFloor = can("view")
	.the("Log")
	.asQuery({
		args: { filter: logFilter },
		handler: async (
			context,
			{ filter }
		): Promise<{ since: number | null }> => {
			const resolved = resolveFilter(context, filter);
			if (resolved === null || !knownEntity(resolved))
				return { since: null };
			const lists = await readSources(
				context,
				resolved,
				filterSpan(resolved),
				LOG_PAGE_SIZE + 1
			);
			const rows = mergeNewest(lists).slice(0, LOG_PAGE_SIZE + 1);
			const floor =
				rows.length > LOG_PAGE_SIZE
					? rows[LOG_PAGE_SIZE - 1]
					: undefined;
			return { since: floor ? floor.at : null };
		},
	});

/** Every row with `at >= since` (all rows when null), newest first, at most LOG_HEAD_MAX. */
export const listSince = can("view")
	.the("Log")
	.asQuery({
		args: { filter: logFilter, since: v.union(v.number(), v.null()) },
		handler: async (context, { filter, since }): Promise<LogEntry[]> => {
			const resolved = resolveFilter(context, filter);
			if (resolved === null || !knownEntity(resolved)) return [];
			const lists = await readSources(
				context,
				resolved,
				filterSpan(resolved, { gte: since ?? 0 }),
				LOG_HEAD_MAX
			);
			const rows = mergeNewest(lists).slice(0, LOG_HEAD_MAX);
			return joinEntries(context, rows);
		},
	});

/**
 * One page of rows with `at < before`, newest first. The cursor is a keyset on
 * `(at, _creationTime)` of the last row returned, so a page cut inside a run of
 * equal `at` values resumes exactly where it stopped.
 */
export const listBefore = can("view")
	.the("Log")
	.asQuery({
		args: {
			filter: logFilter,
			before: v.number(),
			paginationOpts: paginationOptsValidator,
		},
		handler: async (
			context,
			{ filter, before, paginationOpts }
		): Promise<PaginationResult<LogEntry>> => {
			const resolved = resolveFilter(context, filter);
			if (resolved === null || !knownEntity(resolved))
				return { page: [], isDone: true, continueCursor: "" };
			const { numItems } = paginationOpts;
			const cursor = decodeCursor(paginationOpts.cursor);
			if (cursor.status === "malformed")
				return { page: [], isDone: true, continueCursor: "" };
			const tie = cursor.status === "fromCursor" ? cursor.tie : null;
			const lists = await readSources(
				context,
				resolved,
				filterSpan(resolved, {
					lt: tie ? Math.min(before, tie.at) : before,
				}),
				numItems
			);
			if (tie)
				lists.push(
					...(await readSources(context, resolved, tie, numItems))
				);
			const rows = mergeNewest(lists);
			const page = rows.slice(0, numItems);
			const last = page.at(-1);
			return {
				page: await joinEntries(context, page),
				isDone:
					lists.every((list) => list.length < numItems) &&
					rows.length <= numItems,
				continueCursor: last
					? encodeCursor(last)
					: (paginationOpts.cursor ?? ""),
			};
		},
	});

/** Activity rows whose label, details, kind, or person or actor name contains a
 *  word part of `text`, optionally narrowed by page, module, actor or person.
 *  Relevance order from the search index, one page at a time. */
export const search = can("view")
	.the("Log")
	.viaCli({
		command: "log.search",
		entity: "log row",
		done: "listed",
		action: "search",
		target: "none",
		row: {
			label: "title",
			facts: ["at", "label", "personName", "actorName"],
		},
		describe:
			"Search the log's rows by label, details, kind, and the full names of the person and actor, matching any part of a word. Relevance order, optionally narrowed by page, module, actor or person.",
		whenToUse:
			"Use when you do not know the id of the person, perk, event, item or task the board asks about, and only its name is known: who changed something, when, or what happened to it. A name matches the rows of that person or actor, so narrow by their person id when you have it.",
	})
	.asQuery({
		args: {
			text: v.string(),
			page: v.optional(activityPage),
			module: v.optional(activityModule),
			actor: v.optional(v.string()),
			person: v.optional(v.string()),
			paginationOpts: paginationOptsValidator,
		},
		handler: async (
			context,
			{ text, page, module, actor, person, paginationOpts }
		): Promise<PaginationResult<LogEntry>> => {
			const actorId =
				actor === undefined ? undefined : personIdOf(context, actor);
			const personId =
				person === undefined ? undefined : personIdOf(context, person);
			if (
				actorId === null ||
				personId === null ||
				!pageAgrees(module, page)
			)
				return { page: [], isDone: true, continueCursor: "" };
			const result = await context.db
				.query("activityLog")
				.withSearchIndex("search_text", (search) => {
					let query = search.search("searchText", text);
					if (module !== undefined)
						query = query.eq("module", module);
					else if (page !== undefined) query = query.eq("page", page);
					if (actorId !== undefined)
						query = query.eq("actorId", actorId);
					if (personId !== undefined)
						query = query.eq("personId", personId);
					return query;
				})
				.paginate(paginationOpts);
			return {
				...result,
				page: await joinEntries(context, result.page),
			};
		},
	});

/** The sides a row is on for one person: `about` if they are its subject,
 *  `by` if they are its actor. */
function sidesOf(row: Doc<"activityLog">, person: Id<"people">): SubjectSide[] {
	return [
		...(row.personId === person ? (["about"] as const) : []),
		...(row.actorId === person ? (["by"] as const) : []),
	];
}

/** A person's rows as subject (`about`: personId), as actor (`by`: actorId),
 *  or both. Each side reads its own newest SUBJECT_LIMIT rows; `both` merges
 *  them newest first, and a row on both sides appears once. */
async function personRows(
	context: QueryCtx,
	subject: { person: Id<"people">; side: PersonSide }
): Promise<LogEntry[]> {
	const about =
		subject.side === "by"
			? []
			: await context.db
					.query("activityLog")
					.withIndex("by_personId_and_at", (range) =>
						range.eq("personId", subject.person)
					)
					.order("desc")
					.take(SUBJECT_LIMIT);
	const by =
		subject.side === "about"
			? []
			: await context.db
					.query("activityLog")
					.withIndex("by_actorId_and_at", (range) =>
						range.eq("actorId", subject.person)
					)
					.order("desc")
					.take(SUBJECT_LIMIT);
	// Both sides together are the newest SUBJECT_LIMIT rows, not two lists.
	const entries = await joinEntries(
		context,
		mergeNewest([about, by]).slice(0, SUBJECT_LIMIT)
	);
	return entries.map((entry) => ({
		...entry,
		sides: sidesOf(entry, subject.person),
	}));
}

/** The history of one person (as subject, as actor, or both) or one entity, newest first. */
export const forSubject = can("view")
	.the("Log")
	.viaCli({
		command: "log.history",
		entity: "log row",
		done: "listed",
		action: "show",
		target: "none",
		row: {
			label: "title",
			facts: ["at", "label", "personName", "actorName"],
		},
		describe:
			"List the history of one person (as the subject or as the actor) or one entity, newest first, up to 200 rows.",
		whenToUse:
			"Use when you know the person, perk, event, item or task the board asks about (its id or key), and want its history. Pass a person id to see what happened to them (side about) or what they did (side by), or an entity key such as perks:<id>.",
	})
	.asQuery({
		args: { subject: subjectArgument },
		handler: async (context, { subject }): Promise<LogEntry[]> => {
			if ("entity" in subject) {
				if (subjectOf(subject.entity) === null) return [];
				const lists = await readSources(
					context,
					{ entity: subject.entity },
					filterSpan({}),
					SUBJECT_LIMIT
				);
				return joinEntries(
					context,
					mergeNewest(lists).slice(0, SUBJECT_LIMIT)
				);
			}
			const person = personIdOf(context, subject.person);
			if (person === null) return [];
			return personRows(context, { person, side: subject.side });
		},
	});

/** How many of an entity's newest rows the label may read: the newest row
 *  that carries a label names the entity. */
const ENTITY_LABEL_SCAN = 20;

/** The label of an entity's newest labelled row, or null when none has one or
 *  the key is not a table key. Names the entity in the log's entity chip. */
export const entityLabel = can("view")
	.the("Log")
	.asQuery({
		args: { entity: v.string() },
		handler: async (context, { entity }): Promise<string | null> => {
			if (subjectOf(entity) === null) return null;
			const newest = await context.db
				.query("activityLog")
				.withIndex("by_entity_and_at", (range) =>
					range.eq("entity", entity)
				)
				.order("desc")
				.take(ENTITY_LABEL_SCAN);
			return newest.find((row) => row.label !== undefined)?.label ?? null;
		},
	});

/** The door attempt a row's details hold, or null when they hold none. */
function attemptOf(
	details: ActivityDetails | undefined
): DoorAttemptView | null {
	if (details?.type !== "door") return null;
	return attemptView(details);
}

/**
 * The caller's own app door attempt, live, for the Doors card. Null, never an
 * error, for a row that is not the caller's or holds no door attempt, so the
 * query cannot be used to probe for row ids. The same rules as any door
 * attempt read, over the activity row. It does not check `doorOpensFor`: someone whose
 * access lapses mid-attempt still sees how their own attempt ended.
 */
export const attempt = gatedInHandler.asQuery({
	args: { id: v.id("activityLog") },
	handler: async (context, { id }): Promise<DoorAttemptView | null> => {
		const person = await personForCurrentUser(context);
		const row = await context.db.get(id);
		if (!person || !row || row.personId !== person._id) return null;
		return attemptOf(row.details);
	},
});
