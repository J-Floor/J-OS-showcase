import type { ActivityModule } from "../../../convex/lib/activity/kinds.ts";

/** The name of each module: the `kind` label of its log rows (the one filter
 *  bucket a row files under) and the palette's "<Module> log". */
export const MODULE_LABEL: Record<ActivityModule, string> = {
	people: "People",
	door: "Door",
	perks: "Perks",
	events: "Events",
	inventory: "Inventory",
	tasks: "Tasks",
	tv: "TV",
	space: "Space",
	chat: "Chat",
	cli: "CLI",
	system: "System",
};
