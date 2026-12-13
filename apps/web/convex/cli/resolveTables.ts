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

/** The args validator for a table name: one literal per entry of RESOLVE_TABLES. */
export const RESOLVE_TABLE = v.union(
	...RESOLVE_TABLES.map((table) => v.literal(table))
);
export type ResolveTable = Infer<typeof RESOLVE_TABLE>;

/** The list commands a name that matched nothing points at, per table, as CLI ids. */
export const RESOLVE_LIST_COMMANDS: Record<ResolveTable, string[]> = {
	people: ["people.list-members", "guests.list"],
	events: ["events.list"],
	perks: ["perks.list"],
	tasks: ["tasks.list"],
	projects: ["projects.list"],
};
