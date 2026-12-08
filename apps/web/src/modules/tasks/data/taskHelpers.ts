import type { Id } from "../../../../convex/_generated/dataModel";
import {
	isoToUtcMidnight,
	utcMidnightToIso,
} from "../../../../convex/lib/time.ts";

import type { Project, Task } from "./tasksData.tsx";

type TaskLike = Pick<Task, "dueDate" | "_creationTime">;
type ProjectLike = Pick<Project, "_id" | "name">;

/** Sentinel filter values for the Tasks assignee filter; any other value is a
 * person id. */
export const ASSIGNEE_FILTER_ALL = "all";
export const ASSIGNEE_FILTER_ME = "me";

/**
 * Filter tasks by the assignee-filter value: `"all"` keeps everything, `"me"`
 * keeps tasks assigned to `currentPersonId`, and any other value keeps tasks
 * assigned to that person id. A `"me"` filter with no resolved current person
 * matches nothing (rather than leaking everyone's tasks while it loads).
 */
export function filterTasksByAssignee<Value extends Pick<Task, "assigneeIds">>(
	tasks: readonly Value[],
	filter: string,
	currentPersonId: Id<"people"> | undefined
): Value[] {
	if (filter === ASSIGNEE_FILTER_ALL) return [...tasks];
	const id = filter === ASSIGNEE_FILTER_ME ? currentPersonId : filter;
	return id === undefined
		? []
		: tasks.filter((task) =>
				task.assigneeIds.some((assignee) => assignee === id)
			);
}

export function isoToMs(iso: string | null): number | undefined {
	return isoToUtcMidnight(iso);
}

export function msToIso(ms: number | null | undefined): string | undefined {
	return ms === null ? undefined : utcMidnightToIso(ms);
}

// Due date ascending; undated tasks sink to the bottom; ties broken by creation.
export function sortColumn<Value extends TaskLike>(
	tasks: readonly Value[]
): Value[] {
	// oxlint-disable-next-line eslint/id-length -- conventional comparator parameter names
	return [...tasks].sort((a, b) => {
		const ad = a.dueDate ?? Infinity;
		const bd = b.dueDate ?? Infinity;
		return ad === bd ? a._creationTime - b._creationTime : ad - bd;
	});
}

export function projectName(
	id: Id<"projects"> | undefined,
	projects: readonly ProjectLike[]
): string | undefined {
	return id
		? projects.find((project) => project._id === id)?.name
		: undefined;
}
