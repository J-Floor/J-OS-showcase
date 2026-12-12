import { ICONS } from "../../shared/icons.ts";
import { lazyPage } from "../../shared/lazyPage.tsx";
import type { ModuleManifest } from "../../shared/moduleManifest.ts";

/** The board's log of every change in the app. Board-only: the ability
 *  check on `Log` hides the menu entry and the route from everyone else. */
export const logModule: ModuleManifest = {
	id: "log",
	label: "Log",
	icon: ICONS.log,
	path: "/log",
	subject: "Log",
	// Code-split: the page and everything only it imports load on first visit.
	view: lazyPage(() =>
		import("./LogPage.tsx").then((loaded) => loaded.LogPage)
	),
};
