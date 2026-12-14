import type { Id } from "../../../../convex/_generated/dataModel";
import { formatDateOnly } from "../../../../convex/lib/time.ts";
import { heldNameOf } from "../../../shared/entity/cardEntry.ts";
import type { Task } from "../data/tasksData.tsx";
import { TASK_STATUSES } from "../kanban/onDrop.ts";

/** The read and cli text views' empty copy: the sheet's own placeholders. */
export const NONE = "None";
const NO_PROJECT = "No project";

/** A status's label, the one the status picker shows. */
export function statusLabelOf(status: Task["status"]): string {
	return (
		TASK_STATUSES.find((option) => option.id === status)?.label ?? status
	);
}

/** The names of the assignees a record holds, in order; undefined when none has a name. */
export function namesOf(
	ids: readonly Id<"people">[],
	names: Readonly<Record<string, string>>
): string[] | undefined {
	const found = ids.flatMap((id) => {
		const name = heldNameOf(names, id);
		return name === undefined ? [] : [name];
	});
	return found.length > 0 ? found : undefined;
}

/** The project's name as the read views show it, or the sheet's empty copy. */
export function projectLabelOf(
	id: Id<"projects"> | null,
	names: Readonly<Record<string, string>>
): string {
	return heldNameOf(names, id) ?? NO_PROJECT;
}

/** A date as the task list shows it, or the sheet's empty copy. */
export function dateTextOf(ms: number | null): string {
	return formatDateOnly(ms ?? undefined) || NONE;
}
