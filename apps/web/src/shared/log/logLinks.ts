import type { Id } from "../../../convex/_generated/dataModel";
import type { EntityTable } from "../../../convex/lib/activity/entry.ts";
import { ACTIVITY_MODULES } from "../../../convex/lib/activity/kinds.ts";
import type { LogFilter } from "../../../convex/lib/activity/read.ts";

/** The log page's filter, plus the search text and the entry it has open. */
/** The page's filter. Its people are ids: `parseLogUrl` makes them so, and the
 *  server's string filter takes them as they are. */
export type LogUrlFilter = Omit<LogFilter, "actor" | "person"> & {
	actor?: Id<"people">;
	person?: Id<"people">;
	q?: string;
	entry?: string;
};

const LOG_PATH = "/log";

/** Where each entity's sheet deep-links, keyed by its table. Items are absent:
 *  their link key is the printed asset tag, which a log row does not carry.
 *  Tables with no sheet deep link (tvSlides) are absent too. */
export const ENTITY_LINK: Partial<
	Record<EntityTable, { path: string; tab?: string; param: string }>
> = {
	perks: { path: "/perks", param: "perk" },
	perkRequests: { path: "/perks", tab: "requests", param: "request" },
	events: { path: "/events", param: "event" },
	itemTypes: { path: "/inventory", tab: "types", param: "type" },
	itemCategories: {
		path: "/inventory",
		tab: "categories",
		param: "category",
	},
	tasks: { path: "/tasks", param: "task" },
	projects: { path: "/tasks", param: "project" },
};

/** The community sheet for a person. */
export function personHref(personId: Id<"people">): string {
	const params = new URLSearchParams({ person: personId });
	return `/community?${params.toString()}`;
}

/** The sheet link for an entity row, or undefined when its table has none. */
export function subjectHref(subject: {
	table: EntityTable;
	id: string;
}): string | undefined {
	const link = ENTITY_LINK[subject.table];
	if (link === undefined) return undefined;
	const params = new URLSearchParams();
	if (link.tab !== undefined) params.set("tab", link.tab);
	params.set(link.param, subject.id);
	return `${link.path}?${params.toString()}`;
}

/** A finite number from a URL param, or undefined when absent or not one. */
function numberParameter(
	search: URLSearchParams,
	key: string
): number | undefined {
	const raw = search.get(key);
	if (raw === null || raw === "") return undefined;
	const value = Number(raw);
	return Number.isFinite(value) ? value : undefined;
}

/** A non-empty string from a URL param, or undefined. */
function textParameter(
	search: URLSearchParams,
	key: string
): string | undefined {
	const raw = search.get(key);
	return raw === null || raw === "" ? undefined : raw;
}

/** The `/log` URL for a filter. `module` is the module chip; empty fields are left out. */
export function logUrl(filter: LogUrlFilter): string {
	const params = new URLSearchParams();
	const fields: Record<string, string | number | undefined> = {
		module: filter.module,
		entity: filter.entity,
		actor: filter.actor,
		person: filter.person,
		from: filter.from,
		to: filter.to,
		q: filter.q,
		entry: filter.entry,
	};
	for (const [key, value] of Object.entries(fields)) {
		if (value !== undefined && value !== "") params.set(key, String(value));
	}
	const query = params.toString();
	return query === "" ? LOG_PATH : `${LOG_PATH}?${query}`;
}

/** The filter a `/log` URL holds. An unknown `module` is dropped, not an error. */
export function parseLogUrl(search: URLSearchParams): LogUrlFilter {
	const filter: LogUrlFilter = {};
	const moduleParameter = textParameter(search, "module");
	const module = ACTIVITY_MODULES.find((value) => value === moduleParameter);
	if (module !== undefined) filter.module = module;
	const entity = textParameter(search, "entity");
	if (entity !== undefined) filter.entity = entity;
	const actor = textParameter(search, "actor");
	if (actor !== undefined) filter.actor = actor as Id<"people">;
	const person = textParameter(search, "person");
	if (person !== undefined) filter.person = person as Id<"people">;
	const from = numberParameter(search, "from");
	if (from !== undefined) filter.from = from;
	const to = numberParameter(search, "to");
	if (to !== undefined) filter.to = to;
	const text = textParameter(search, "q");
	if (text !== undefined) filter.q = text;
	const entry = textParameter(search, "entry");
	if (entry !== undefined) filter.entry = entry;
	return filter;
}
