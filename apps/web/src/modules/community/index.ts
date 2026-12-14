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
};
