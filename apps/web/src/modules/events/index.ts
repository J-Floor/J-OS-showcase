import { api } from "../../../convex/_generated/api";
import { prefetch } from "../../shared/data/queryKeeper.ts";
import { ICONS } from "../../shared/icons.ts";
import { lazyPage } from "../../shared/lazyPage.tsx";
import { PAGE_LABEL } from "../../shared/log/moduleLabels.ts";
import type { ModuleManifest } from "../../shared/moduleManifest.ts";

export const eventsModule: ModuleManifest = {
	id: "events",
	label: PAGE_LABEL.events,
	icon: ICONS.events,
	path: "/events",
	subject: "Events",
	// Code-split: the page and everything only it imports load on first visit.
	view: lazyPage(() =>
		import("./EventsPage.tsx").then((loaded) => loaded.EventsPage)
	),
	prefetch: () => {
		prefetch(api.events.listEvents, {});
	},
};
