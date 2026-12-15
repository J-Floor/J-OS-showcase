import { api } from "../../../convex/_generated/api";
import { ICONS } from "../../shared/icons.ts";
import { lazyPage } from "../../shared/lazyPage.tsx";
import { PAGE_LABEL } from "../../shared/log/moduleLabels.ts";
import type { ModuleManifest } from "../../shared/moduleManifest.ts";

export const communityModule: ModuleManifest = {
	id: "community",
	label: PAGE_LABEL.community,
	icon: ICONS.community,
	path: "/community",
	subject: "Community",
	// Code-split: the page and everything only it imports load on first visit.
	view: lazyPage(() =>
		import("./CommunityPage.tsx").then((loaded) => loaded.CommunityPage)
	),
	listQueries: [
		{ query: api.people.getCurrentPerson },
		{
			query: api.applications.list,
			needs: { action: "view", subject: "Applications" },
		},
		{
			query: api.people.listMembers,
			needs: { action: "view", subject: "Members" },
		},
		{
			query: api.people.listGuests,
			needs: { action: "view", subject: "Guests" },
		},
	],
};
