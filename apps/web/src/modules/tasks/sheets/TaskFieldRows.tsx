import {
	type FieldInputEvent,
	Input,
	PropertyRow,
	Select,
	SingleSelect,
} from "@j-os/design-system";
import { type Accessor, For, type JSX } from "solid-js";

import type { Id } from "../../../../convex/_generated/dataModel";
import { NAME_MAX, TEXT_MAX } from "../../../../convex/lib/validate.ts";
import { celebrate } from "../../../lib/celebrate.ts";
import { createEntityPatch } from "../../../shared/entity/createEntityPatch.ts";
import { InlineError } from "../../../shared/InlineError.tsx";
import type { SyncedField } from "../../../shared/syncedField.ts";
import type { Person, Project, Task, TaskPatch } from "../data/tasksData.tsx";
import { taskFields } from "../fields.ts";
import { TASK_STATUSES } from "../kanban/onDrop.ts";

import { AssigneeSelect } from "./fields/AssigneeSelect.tsx";
import { DateField } from "./fields/DateField.tsx";
import { ProjectSelect } from "./fields/ProjectSelect.tsx";
import { SheetDescriptionRow } from "./SheetDescriptionRow.tsx";
import styles from "./TaskSheet.module.scss";

/** The task's fields as the rows show and commit them. A saved task binds
 *  them to its row; a create form binds them to local state. */
export type TaskRowFields = {
	title: SyncedField<string, Id<"tasks">>;
	status: SyncedField<Task["status"], Id<"tasks">>;
	assignees: SyncedField<Id<"people">[], Id<"tasks">>;
	projectId: SyncedField<Id<"projects"> | null, Id<"tasks">>;
	dueDate: SyncedField<number | null, Id<"tasks">>;
	description: SyncedField<string | null, Id<"tasks">>;
};

/** The status picker. Completing a task bursts confetti from its row. The
 *  pick commits first: the save must never depend on the decorative confetti. */
function StatusRow(props: { status: TaskRowFields["status"] }) {
	// Anchors the completion confetti to the Status row.
	let statusRowElement: HTMLDivElement | undefined;
	return (
		<PropertyRow
			field={taskFields.status}
			ref={(element) => {
				statusRowElement = element;
			}}
		>
			<SingleSelect
				required
				label={taskFields.status.label}
				labelHidden
				values={TASK_STATUSES.map((status) => status.id)}
				value={props.status.value()}
				onCommit={(next) => {
					const isCompleted =
						next === "done" && props.status.value() !== "done";
					const result = props.status.commit(next);
					if (isCompleted) {
						// Decorative only: a failure is ignored.
						celebrate(statusRowElement);
					}
					return result;
				}}
			>
				<For each={TASK_STATUSES}>
					{(status) => (
						<Select.Option value={status.id}>
							{status.label}
						</Select.Option>
					)}
				</For>
			</SingleSelect>
		</PropertyRow>
	);
}

/** Assignees, project and due date. `resetKey` is the saved task's id; a
 *  create form has none. */
function TaskDetailRows(props: {
	fields: TaskRowFields;
	resetKey: Id<"tasks"> | undefined;
	people: Person[];
	projects: Project[];
}) {
	return (
		<>
			<PropertyRow field={taskFields.assigneeIds}>
				<AssigneeSelect
					label={taskFields.assigneeIds.label}
					people={props.people}
					value={props.fields.assignees.value()}
					resetKey={props.resetKey}
					onCommit={(ids, key) =>
						props.fields.assignees.commit([...ids], key)
					}
				/>
			</PropertyRow>

			<PropertyRow field={taskFields.projectId}>
				<ProjectSelect
					label={taskFields.projectId.label}
					projects={props.projects}
					value={props.fields.projectId.value()}
					resetKey={props.resetKey}
					onCommit={(id, key) =>
						props.fields.projectId.commit(id, key)
					}
				/>
			</PropertyRow>

			<PropertyRow field={taskFields.dueDate}>
				<DateField
					label={taskFields.dueDate.label}
					value={props.fields.dueDate.value()}
					resetKey={props.resetKey}
					onCommit={(ms, key) => props.fields.dueDate.commit(ms, key)}
				/>
			</PropertyRow>
		</>
	);
}

/** The task's editable rows, in order: title, status, the detail rows and
 *  the description. `onInput` hears each keystroke in a text field (the create
 *  form's Create button follows it); a saved task passes none. */
export function TaskRows(props: {
	fields: TaskRowFields;
	resetKey: Id<"tasks"> | undefined;
	people: Person[];
	projects: Project[];
	onInput?:
		| ((name: "title" | "description", text: string) => void)
		| undefined;
	setTitleElement: (element: HTMLInputElement) => void;
}): JSX.Element {
	return (
		<>
			<Input
				label="Title"
				maxLength={NAME_MAX}
				required
				ref={props.setTitleElement}
				class={styles.titleInput}
				placeholder="Task title"
				value={props.fields.title.value()}
				resetKey={props.resetKey}
				onCommit={(value, key) => props.fields.title.commit(value, key)}
				onInput={(event: FieldInputEvent<HTMLInputElement>) => {
					props.onInput?.("title", event.currentTarget.value);
				}}
			/>
			<StatusRow status={props.fields.status} />
			<TaskDetailRows
				fields={props.fields}
				resetKey={props.resetKey}
				people={props.people}
				projects={props.projects}
			/>
			<SheetDescriptionRow
				description={props.fields.description}
				resetKey={props.resetKey}
				maxLength={TEXT_MAX}
				onInput={(text: string) => {
					props.onInput?.("description", text);
				}}
			/>
		</>
	);
}

/** The rows of an existing task. Mounted only while a row exists, so each
 *  save names its row (`id`): a dirty edit commits to the task it began on. */
export function TaskSavedFields(props: {
	id: Accessor<Id<"tasks">>;
	task: Accessor<Task | undefined>;
	update: (args: { id: Id<"tasks"> } & TaskPatch) => Promise<unknown>;
	isOpen: Accessor<boolean>;
	formError: Accessor<string | null>;
	people: Person[];
	projects: Project[];
	setTitleElement: (element: HTMLInputElement) => void;
}): JSX.Element {
	const { patch, error } = createEntityPatch<TaskPatch, Id<"tasks">>({
		key: () => props.id(),
		write: (rowId, change) => props.update({ id: rowId, ...change }),
		isOpen: () => props.isOpen(),
	});
	const fields: TaskRowFields = {
		title: {
			value: () => props.task()?.title ?? "",
			commit: (value, key) => patch({ title: value }, key),
		},
		status: {
			value: () => props.task()?.status ?? "backlog",
			commit: (value, key) => patch({ status: value }, key),
		},
		assignees: {
			value: () => props.task()?.assigneeIds ?? [],
			commit: (value, key) => patch({ assigneeIds: value }, key),
		},
		projectId: {
			value: () => props.task()?.projectId ?? null,
			commit: (value, key) => patch({ projectId: value }, key),
		},
		dueDate: {
			value: () => props.task()?.dueDate ?? null,
			commit: (value, key) => patch({ dueDate: value }, key),
		},
		description: {
			value: () => props.task()?.description ?? null,
			commit: (value, key) => patch({ description: value }, key),
		},
	};
	return (
		<>
			<TaskRows
				fields={fields}
				resetKey={props.id()}
				people={props.people}
				projects={props.projects}
				setTitleElement={props.setTitleElement}
			/>
			<InlineError message={error() ?? props.formError()} />
		</>
	);
}
