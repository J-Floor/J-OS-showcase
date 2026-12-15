import { api } from "../../../convex/_generated/api";
import { ICONS } from "../../shared/icons.ts";
import { lazyPage } from "../../shared/lazyPage.tsx";
import { PAGE_LABEL } from "../../shared/log/moduleLabels.ts";
import type { ModuleManifest } from "../../shared/moduleManifest.ts";

export const tasksModule: ModuleManifest = {
	id: "tasks",
	label: PAGE_LABEL.tasks,
	icon: ICONS.task,
	path: "/tasks",
	subject: "Tasks",
	// Code-split: the page and everything only it imports load on first visit.
	view: lazyPage(() =>
		import("./TasksPage.tsx").then((loaded) => loaded.TasksPage)
	),
	listQueries: [{ query: api.tasks.list }, { query: api.projects.list }],
};
