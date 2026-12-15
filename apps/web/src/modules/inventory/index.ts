import { api } from "../../../convex/_generated/api";
import { ICONS } from "../../shared/icons.ts";
import { lazyPage } from "../../shared/lazyPage.tsx";
import { PAGE_LABEL } from "../../shared/log/moduleLabels.ts";
import type { ModuleManifest } from "../../shared/moduleManifest.ts";

export const inventoryModule: ModuleManifest = {
	id: "inventory",
	label: PAGE_LABEL.inventory,
	icon: ICONS.inventory,
	path: "/inventory",
	subject: "Inventory",
	// Code-split: the page and everything only it imports load on first visit.
	view: lazyPage(() =>
		import("./InventoryPage.tsx").then((loaded) => loaded.InventoryPage)
	),
	listQueries: [
		{ query: api.inventory.listItems },
		{ query: api.inventory.listItemTypes },
		{ query: api.inventory.listCategories },
	],
};
