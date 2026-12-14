import {
	type FieldInputEvent,
	Input,
	Select,
	SingleSelect,
} from "@j-os/design-system";
import { type Accessor, For, type JSX, Show } from "solid-js";

import type { Id } from "../../../../convex/_generated/dataModel";
import { NAME_MAX, TEXT_MAX } from "../../../../convex/lib/validate.ts";
import { celebrate } from "../../../lib/celebrate.ts";
import {
	type CardMode,
	isShown,
	modeOf,
	ModeRow,
	ModeValue,
} from "../../../shared/entity/cardMode.tsx";
import { createEntityPatch } from "../../../shared/entity/createEntityPatch.ts";
import { InlineError } from "../../../shared/InlineError.tsx";
import type { SyncedField } from "../../../shared/syncedField.ts";
import { AssigneeNames } from "../AssigneeNames.tsx";
import type { Person, Project, Task, TaskPatch } from "../data/tasksData.tsx";
import { taskFields } from "../fields.ts";
import { TASK_STATUSES } from "../kanban/onDrop.ts";

import { AssigneeSelect } from "./fields/AssigneeSelect.tsx";
import { DateField } from "./fields/DateField.tsx";
import { ProjectSelect } from "./fields/ProjectSelect.tsx";
import { ReadTitle } from "./ReadTitle.tsx";
import { SheetDescriptionRow } from "./SheetDescriptionRow.tsx";
import styles from "./TaskSheet.module.scss";
import {
	dateTextOf,
	NONE,
	namesOf,
	projectLabelOf,
	statusLabelOf,
} from "./taskTextValues.ts";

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

/** The task's rows, by the record's schema field names (a card's `fields` and `before` use them). */
export type TaskField =
	| "title"
	| "status"
	| "assigneeIds"
	| "projectId"
	| "dueDate"
	| "description";

/** The status picker. Completing a task bursts confetti from its row. The
 *  pick commits first: the save must never depend on the decorative confetti. */
function StatusRow(props: {
	status: TaskRowFields["status"];
	mode: CardMode<TaskField>;
}) {
	// Anchors the completion confetti to the Status row.
	let statusRowElement: HTMLDivElement | undefined;
	return (
		<ModeRow
			mode={props.mode}
			name="status"
			title={{ field: taskFields.status }}
			field={props.status}
			ref={(element) => {
				statusRowElement = element;
			}}
		>
			{(field, isLocked) => (
				<Show
					when={!isLocked}
					fallback={<span>{statusLabelOf(field.value())}</span>}
				>
					<SingleSelect
						required
						label={taskFields.status.label}
						labelHidden
						values={TASK_STATUSES.map((status) => status.id)}
						value={field.value()}
						onCommit={(next) => {
							const isCompleted =
								next === "done" && field.value() !== "done";
							const result = field.commit(next);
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
				</Show>
			)}
		</ModeRow>
	);
}

/** The project row of a task: its picker, or its project's name as text. */
function ProjectRow(props: {
	fields: TaskRowFields;
	mode: CardMode<TaskField>;
	resetKey: Id<"tasks"> | undefined;
	projects: Project[];
	names: Readonly<Record<string, string>>;
}) {
	return (
		<ModeRow
			mode={props.mode}
			name="projectId"
			title={{ field: taskFields.projectId }}
			field={props.fields.projectId}
		>
			{(field, isLocked) => (
				<Show
					when={!isLocked}
					fallback={
						<span>
							{projectLabelOf(field.value(), props.names)}
						</span>
					}
				>
					<ProjectSelect
						label={taskFields.projectId.label}
						projects={props.projects}
						value={field.value()}
						resetKey={props.resetKey}
						onCommit={(id, key) => field.commit(id, key)}
					/>
				</Show>
			)}
		</ModeRow>
	);
}

/** The due date row: a date picker, or the date as text. */
function DueDateRow(props: {
	fields: TaskRowFields;
	mode: CardMode<TaskField>;
	resetKey: Id<"tasks"> | undefined;
}) {
	return (
		<ModeRow
			mode={props.mode}
			name="dueDate"
			title={{ field: taskFields.dueDate }}
			field={props.fields.dueDate}
		>
			{(field, isLocked) => (
				<Show
					when={!isLocked}
					fallback={<span>{dateTextOf(field.value())}</span>}
				>
					<DateField
						label={taskFields.dueDate.label}
						value={field.value()}
						resetKey={props.resetKey}
						onCommit={(ms, key) => field.commit(ms, key)}
					/>
				</Show>
			)}
		</ModeRow>
	);
}

/** Assignees, project and due date. `resetKey` is the saved task's id; a
 *  create form has none. */
function TaskDetailRows(props: {
	fields: TaskRowFields;
	mode: CardMode<TaskField>;
	resetKey: Id<"tasks"> | undefined;
	people: Person[];
	projects: Project[];
	names: Readonly<Record<string, string>>;
}) {
	return (
		<>
			<ModeRow
				mode={props.mode}
				name="assigneeIds"
				title={{ field: taskFields.assigneeIds }}
				field={props.fields.assignees}
			>
				{(field, isLocked) => (
					<Show
						when={!isLocked}
						fallback={
							<Show
								when={namesOf(field.value(), props.names)}
								fallback={<span>{NONE}</span>}
							>
								{(names) => <AssigneeNames names={names()} />}
							</Show>
						}
					>
						<AssigneeSelect
							label={taskFields.assigneeIds.label}
							people={props.people}
							value={field.value()}
							resetKey={props.resetKey}
							onCommit={(ids, key) => field.commit([...ids], key)}
						/>
					</Show>
				)}
			</ModeRow>

			<ProjectRow
				fields={props.fields}
				mode={props.mode}
				resetKey={props.resetKey}
				projects={props.projects}
				names={props.names}
			/>

			<DueDateRow
				fields={props.fields}
				mode={props.mode}
				resetKey={props.resetKey}
			/>
		</>
	);
}

/** The title row: an input, or the title as text. */
function TitleRow(props: {
	fields: TaskRowFields;
	mode: CardMode<TaskField>;
	resetKey: Id<"tasks"> | undefined;
	setTitleElement: (element: HTMLInputElement) => void;
	onInput?:
		| ((name: "title" | "description", text: string) => void)
		| undefined;
}): JSX.Element {
	return (
		<Show when={isShown(modeOf(props.mode), "title")}>
			<ModeValue
				mode={modeOf(props.mode)}
				name="title"
				label="Title"
				field={props.fields.title}
			>
				{(field, isLocked, isLabelHidden) => (
					<Show
						when={!isLocked}
						fallback={
							<ReadTitle
								label="Title"
								labelHidden={isLabelHidden}
								value={field.value()}
							/>
						}
					>
						<Input
							label="Title"
							maxLength={NAME_MAX}
							required
							ref={props.setTitleElement}
							class={styles.titleInput}
							placeholder="Task title"
							value={field.value()}
							resetKey={props.resetKey}
							onCommit={(value, key) => field.commit(value, key)}
							onInput={(
								event: FieldInputEvent<HTMLInputElement>
							) => {
								props.onInput?.(
									"title",
									event.currentTarget.value
								);
							}}
						/>
					</Show>
				)}
			</ModeValue>
		</Show>
	);
}

/** The description row: the text area, or the description as text. */
function DescriptionRow(props: {
	fields: TaskRowFields;
	mode: CardMode<TaskField>;
	resetKey: Id<"tasks"> | undefined;
	onInput?:
		| ((name: "title" | "description", text: string) => void)
		| undefined;
}): JSX.Element {
	return (
		<Show when={isShown(modeOf(props.mode), "description")}>
			<ModeValue
				mode={modeOf(props.mode)}
				name="description"
				label="Description"
				field={props.fields.description}
			>
				{(field, isLocked, isLabelHidden) => (
					<SheetDescriptionRow
						description={field}
						readOnly={isLocked}
						labelHidden={isLabelHidden}
						resetKey={props.resetKey}
						maxLength={TEXT_MAX}
						onInput={(text: string) => {
							props.onInput?.("description", text);
						}}
					/>
				)}
			</ModeValue>
		</Show>
	);
}

/** The task's editable rows, in order: title, status, the detail rows and
 *  the description. `onInput` hears each keystroke in a text field (the create
 *  form's Create button follows it); a saved task passes none. `mode` is the
 *  card's: edit (the default), read, or the CLI's read-only rows with old → new. */
export function TaskRows(props: {
	fields: TaskRowFields;
	mode?: CardMode<TaskField>;
	resetKey: Id<"tasks"> | undefined;
	people: Person[];
	projects: Project[];
	/** The display names a held record carries, by id. The read and cli text views use them. */
	names?: Readonly<Record<string, string>>;
	onInput?:
		| ((name: "title" | "description", text: string) => void)
		| undefined;
	setTitleElement: (element: HTMLInputElement) => void;
}): JSX.Element {
	return (
		<>
			<TitleRow
				fields={props.fields}
				mode={modeOf(props.mode)}
				resetKey={props.resetKey}
				setTitleElement={props.setTitleElement}
				onInput={props.onInput}
			/>
			<StatusRow status={props.fields.status} mode={modeOf(props.mode)} />
			<TaskDetailRows
				fields={props.fields}
				mode={modeOf(props.mode)}
				resetKey={props.resetKey}
				people={props.people}
				projects={props.projects}
				names={props.names ?? {}}
			/>
			<DescriptionRow
				fields={props.fields}
				mode={modeOf(props.mode)}
				resetKey={props.resetKey}
				onInput={props.onInput}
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
