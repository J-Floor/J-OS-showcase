import type { Project, ProjectPatch } from "../data/tasksData.tsx";

/** A project's start and end, saved together. */
export type ProjectDates = { start: number | null; end: number | null };

/** The dates a project holds on the server (none when unset). */
export function datesOf(project: Project | undefined): ProjectDates {
	return {
		start: project?.startDate ?? null,
		end: project?.endDate ?? null,
	};
}

/** Moves one edge of `current` to `ms`, dragging the other edge along when
 *  the range would invert: pushing start past end drags end with it, pulling
 *  end before start drags start back. */
export function dragDates(
	current: ProjectDates,
	side: "start" | "end",
	ms: number | null
): ProjectDates {
	if (side === "start") {
		const end = current.end;
		return {
			start: ms,
			end: ms !== null && end !== null && ms > end ? ms : end,
		};
	}
	const start = current.start;
	return {
		start: ms !== null && start !== null && ms < start ? ms : start,
		end: ms,
	};
}

/** The fields of `next` that differ from `current`: the one patch a date
 *  edit sends. Unchanged dates are left out. */
export function projectDatesPatch(
	next: ProjectDates,
	current: ProjectDates
): Pick<ProjectPatch, "startDate" | "endDate"> {
	return {
		...(next.start !== current.start && { startDate: next.start }),
		...(next.end !== current.end && { endDate: next.end }),
	};
}
