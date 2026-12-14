import type { Accessor } from "solid-js";

import { api } from "../../../convex/_generated/api";
import type { ProjectRow } from "../../../convex/projects.ts";
import type { TaskRow } from "../../../convex/tasks.ts";
import { useQuery } from "../../shared/data/useQuery.ts";
import { cliCardsFrom } from "../../shared/entity/cardEntry.ts";
import type { EntityDescriptor } from "../../shared/entity/entityDescriptor.ts";
import { lazyPeek } from "../../shared/entity/lazyPeek.tsx";
import { ICONS } from "../../shared/icons.ts";

/** `useRows` factory for the task descriptor — wraps `tasks.list`. Must be
 *  called inside a component (never at module scope). */
// dry-ignore -- descriptor row hooks for unrelated queries
function useTaskRows(): Accessor<TaskRow[] | undefined> {
	const tasks = useQuery(api.tasks.list, {});
	return tasks.data;
}

/** `useRows` factory for the project descriptor — wraps `projects.list`. Must
 *  be called inside a component (never at module scope). */
function useProjectRows(): Accessor<ProjectRow[] | undefined> {
	const projects = useQuery(api.projects.list, {});
	return projects.data;
}

/** Task entity descriptor: board/core-visible kanban row, linking into the
 *  Tasks tab (`?task=<id>`). */
export const taskEntity: EntityDescriptor<TaskRow> = {
	key: "task",
	route: "/tasks",
	param: "task",
	group: "Tasks",
	icon: ICONS.task,
	useRows: useTaskRows,
	label: (row) => row.title,
	detail: (row) => row.status,
	ability: { action: "view", subject: "Tasks" },
	peek: lazyPeek(() =>
		import("./TaskPeek.tsx").then((module) => module.TaskPeek)
	),
};

/** Project entity descriptor: board/core-visible timeline row, linking into
 *  the Projects tab (`?project=<id>`). */
export const projectEntity: EntityDescriptor<ProjectRow> = {
	key: "project",
	route: "/tasks",
	param: "project",
	group: "Projects",
	icon: ICONS.project,
	useRows: useProjectRows,
	label: (row) => row.name,
	ability: { action: "view", subject: "Tasks" },
	peek: lazyPeek(() =>
		import("./ProjectPeek.tsx").then((module) => module.ProjectPeek)
	),
};

/** The CLI approval cards for this module's held commands (tasks and projects), loaded on demand. */
export const loadTasksCliCards = cliCardsFrom(
	() =>
		import("./cli/taskCliCards.tsx").then(
			(module) => module.TASK_CLI_CARDS
		),
	() =>
		import("./cli/projectCliCards.tsx").then(
			(module) => module.PROJECT_CLI_CARDS
		)
);
