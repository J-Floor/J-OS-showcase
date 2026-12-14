import { createMemo } from "solid-js";

import type { Doc } from "../../../../convex/_generated/dataModel";
import type { PageCardRecord } from "../../../../convex/cli/heldCard.ts";
import {
	type CliCards,
	cliModeOf,
	valuesOf,
} from "../../../shared/entity/cardEntry.ts";
import { fixedField } from "../../../shared/entity/cardMode.tsx";
import { useProjects } from "../data/tasksData.tsx";
import {
	TaskRows,
	type TaskField,
	type TaskRowFields,
} from "../sheets/TaskFieldRows.tsx";

/** The task's row bindings for a held record: the values it holds, read-only. */
function fixedFieldsOf(record: PageCardRecord): TaskRowFields {
	// The server stores task fields under their schema names.
	const values = valuesOf<Doc<"tasks">>(record);
	return {
		title: fixedField(values.title ?? ""),
		status: fixedField(values.status ?? "backlog"),
		assignees: fixedField(values.assigneeIds ?? []),
		projectId: fixedField(values.projectId ?? null),
		dueDate: fixedField(values.dueDate ?? null),
		description: fixedField(values.description ?? null),
	};
}

/** A held task call's card: the record's fields as text, with old → new where it changed. */
function TaskCliCard(props: { record: PageCardRecord }) {
	const projects = useProjects();
	const fields = createMemo(() => fixedFieldsOf(props.record));
	return (
		<TaskRows
			mode={cliModeOf<TaskField>(props.record)}
			fields={fields()}
			resetKey={undefined}
			people={[]}
			projects={projects.data() ?? []}
			names={props.record.names}
			setTitleElement={() => {}}
		/>
	);
}

/** The task commands' CLI cards, by command id. */
export const TASK_CLI_CARDS: CliCards = {
	"tasks.create": TaskCliCard,
	"tasks.update": TaskCliCard,
	"tasks.remove": TaskCliCard,
	"tasks.remove-many": TaskCliCard,
};
