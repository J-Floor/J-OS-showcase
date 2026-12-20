import { api } from "../../../convex/_generated/api";
import { ICONS } from "../../shared/icons.ts";
import { lazyPage } from "../../shared/lazyPage.tsx";
import { PAGE_LABEL } from "../../shared/log/moduleLabels.ts";
import type { ModuleManifest } from "../../shared/moduleManifest.ts";

export const spaceModule: ModuleManifest = {
	id: "space",
	label: PAGE_LABEL.space,
	icon: ICONS.space,
	path: "/space",
	subject: "Space",
	// Code-split: the page and everything only it imports load on first visit.
	view: lazyPage(() =>
		import("./SpacePage.tsx").then((loaded) => loaded.SpacePage)
	),
	listQueries: [
		{ query: api.people.getCurrentPerson },
		{ query: api.door.doorContacts },
		{ query: api.door.notRespondingDoors },
		{
			query: api.wifi.get,
			needs: { action: "view", subject: "SpaceInfo" },
		},
		{
			query: api.occupancy.current,
			needs: { action: "view", subject: "SpaceInfo" },
		},
	],
};
