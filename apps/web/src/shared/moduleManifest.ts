import type { FunctionReference } from "convex/server";

import type { Permission, Subject } from "../lib/ability.tsx";

import type { LazyPage } from "./lazyPage.tsx";

/** One query a page's first view reads, always with `{}`. `needs` is the
 *  query's own backend permission, where it is tighter than the page's. */
export type ListQuery = {
	query: FunctionReference<"query", "public", Record<string, never>>;
	needs?: Permission;
};

/** Shape every module manifest follows; the registry renders one route + sidebar
 * entry per manifest. */
export type ModuleManifest = {
	id: string;
	label: string;
	/** Material Symbols ligature shown in the (collapsed) sidebar. */
	icon: string;
	path: string;
	/** Ability subject; the sidebar shows the module when the user can "view" it. */
	subject: Subject;
	view: LazyPage;
	/** What the page's first view reads, warmed ahead of a visit. */
	listQueries?: readonly ListQuery[];
};
