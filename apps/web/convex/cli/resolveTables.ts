// The tables a CLI name lookup resolves in, and the list commands it points at. Pure
// data: the manifest build reads it, and so does `cli/resolve.ts`.
import { v, type Infer } from "convex/values";

/** The tables a name can resolve in. The manifest marks the id args that name one of these. */
export const RESOLVE_TABLES = [
	"people",
	"events",
	"perks",
	"tasks",
	"projects",
] as const;

/** The tables a CLI-visible record's key may name, `<table>:<id>`: the ones the CLI's modules write
 *  to the log. A test pins each to the schema. The TV, Wi-Fi and door tables are left out on purpose. */
export const ENTITY_KEY_TABLES: readonly string[] = [
	"chatSuggestions",
	"events",
	"itemCategories",
	"itemTypes",
	"items",
	"perkRequests",
	"perks",
	"projects",
	"signatures",
	"tasks",
];

/** The string fields that hold a record's table key, and the tables each one may name. A name after
 *  the table resolves through the same lookup as an id arg. The manifest marks these fields. */
export const ENTITY_KEY_FIELDS: Readonly<Record<string, readonly string[]>> = {
	entity: ENTITY_KEY_TABLES,
};

/** The args validator for a table name: one literal per entry of RESOLVE_TABLES. */
export const RESOLVE_TABLE = v.union(
	...RESOLVE_TABLES.map((table) => v.literal(table))
);
export type ResolveTable = Infer<typeof RESOLVE_TABLE>;

/** What a name lookup says about one table: its noun and plural (for help and result lines), sample
 *  names for help examples (fake, `example.com` style), and the list command a name that matched
 *  nothing points at. The manifest carries it per table. */
export type ResolveTableInfo = {
	noun: string;
	plural: string;
	examples: string[];
	list: string;
	/** What an empty reference reads as, e.g. "No project". */
	none: string;
};

export const RESOLVE_TABLE_INFO: Record<ResolveTable, ResolveTableInfo> = {
	people: {
		noun: "person",
		plural: "people",
		examples: ["Ada Example", "Grace Example"],
		list: "people.list-members",
		none: "No one",
	},
	events: {
		noun: "event",
		plural: "events",
		examples: ["Example demo night", "Board games night"],
		list: "events.list",
		none: "No event",
	},
	perks: {
		noun: "perk",
		plural: "perks",
		examples: ["Example perk", "Example discount"],
		list: "perks.list",
		none: "No perk",
	},
	tasks: {
		noun: "task",
		plural: "tasks",
		examples: ["Check the fire extinguishers", "Sort the storage room"],
		list: "tasks.list",
		none: "No task",
	},
	projects: {
		noun: "project",
		plural: "projects",
		examples: ["Example project", "Example workshop"],
		list: "projects.list",
		none: "No project",
	},
};
