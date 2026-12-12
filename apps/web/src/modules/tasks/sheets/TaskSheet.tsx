import { PropertyRow, Sheet, createSaveTracker } from "@j-os/design-system";
import { type JSX, Show } from "solid-js";

import type { Id } from "../../../../convex/_generated/dataModel";
import { RowActionButton } from "../../../shared/actions/RowActions.tsx";
import { createSheetActions } from "../../../shared/actions/sheetActions.tsx";
import type { ConfirmOptions } from "../../../shared/confirm.tsx";
import { createLocalForm } from "../../../shared/createLocalForm.ts";
import { useBoardLevel } from "../../../shared/data/boardLevel.tsx";
import type { SheetNavState } from "../../../shared/entity/createSheetNav.ts";
import {
	createEntityCommands,
	createEntityDraft,
} from "../../../shared/entity/entityCommands.ts";
import { EntitySheetHeader } from "../../../shared/entity/EntitySheetHeader.tsx";
import { SheetCreateFooter } from "../../../shared/entity/SheetCreateFooter.tsx";
import { ICONS } from "../../../shared/icons.ts";
import { InlineError } from "../../../shared/InlineError.tsx";
import { HistorySection } from "../../../shared/log/HistorySection.tsx";
import type { SheetOpenProps } from "../../../shared/types.ts";
import { rowViewKey } from "../../../shared/views/viewKey.ts";
import type { Task } from "../data/tasksData.tsx";
import {
	useProjects,
	useTaskActions,
	useTaskUpdate,
} from "../data/tasksData.tsx";
import { taskEntity } from "../entity.ts";
import { taskFields } from "../fields.ts";

import {
	TaskRows,
	TaskSavedFields,
	type TaskRowFields,
} from "./TaskFieldRows.tsx";

const DELETE_TASK_CONFIRM: ConfirmOptions = {
	title: "Delete task?",
	message: "This removes the task.",
	confirmLabel: "Delete",
	tone: "danger",
};

/**
 * Placeholder field layout shown by `Sheet.Skeleton` while
 * `loading` is true — an open row whose data hasn't arrived yet. Shaped like
 * the loaded field list (mirrors `EventFieldsPlaceholder`); literal
 * "placeholder" text, never real or create-form copy.
 */
function TaskFieldsPlaceholder() {
	return (
		<>
			<PropertyRow icon={ICONS.name} label="Title">
				<span>placeholder</span>
			</PropertyRow>
			<PropertyRow field={taskFields.status}>
				<span>placeholder</span>
			</PropertyRow>
			<PropertyRow field={taskFields.assigneeIds}>
				<span>placeholder</span>
			</PropertyRow>
			<PropertyRow field={taskFields.projectId}>
				<span>placeholder</span>
			</PropertyRow>
			<PropertyRow field={taskFields.dueDate}>
				<span>placeholder</span>
			</PropertyRow>
			<PropertyRow icon={ICONS.description} label="Description">
				<span>placeholder</span>
			</PropertyRow>
		</>
	);
}

type TaskSheetProps = SheetOpenProps & {
	task?: Task | undefined;
	/** Status the form starts with in create mode (e.g. a column's "+" prefills it). */
	initialStatus?: Task["status"] | undefined;
	/** True when the sheet is open for a real row (`requestedId()` set) whose
	 *  data hasn't loaded yet — distinct from create, where there is no id at
	 *  all. Wins over `task` (which is undefined in both states). */
	loading?: boolean | undefined;
	nav?: SheetNavState | undefined;
};

/** The create form's values, each a local field: nothing is written until
 *  Create. The form starts over each time the sheet opens. */
function createTaskForm(props: TaskSheetProps) {
	const local = createLocalForm(() => (props.open ? true : undefined));
	const fields = {
		title: local.field(() => ""),
		status: local.field<Task["status"]>(
			() => props.initialStatus ?? "backlog"
		),
		assignees: local.field<Id<"people">[]>(() => []),
		projectId: local.field<Id<"projects"> | null>(() => null),
		dueDate: local.field<number | null>(() => null),
		description: local.field<string | null>(() => null),
	};
	return {
		fields: {
			title: fields.title.field,
			status: fields.status.field,
			assignees: fields.assignees.field,
			projectId: fields.projectId.field,
			dueDate: fields.dueDate.field,
			description: fields.description.field,
		} satisfies TaskRowFields,
		/** A keystroke in a text field: the Create button follows it. */
		onInput: (name: "title" | "description", text: string) => {
			if (name === "title") fields.title.set(text);
			else fields.description.set(text);
		},
	};
}

/** The sheet's create and delete, the create form, and the failure they
 *  report through. */
function createTaskSheet(props: TaskSheetProps, isEdit: () => boolean) {
	const saves = createSaveTracker();
	const commands = createEntityCommands({
		id: () => props.task?._id,
		actions: useTaskActions(),
		onClose: () => {
			draft.onOpenChange(false);
		},
	});
	const form = createTaskForm(props);
	const draft = createEntityDraft(props, isEdit, form.fields, "new task");

	async function createTask() {
		const { fields } = form;
		if (!fields.title.value().trim()) return;
		await commands.create({
			title: fields.title.value(),
			status: fields.status.value(),
			assigneeIds: fields.assignees.value(),
			projectId: fields.projectId.value(),
			dueDate: fields.dueDate.value(),
			description: fields.description.value(),
		});
	}

	const actions = createSheetActions<Task>({
		scope: "task-sheet",
		noun: "task",
		confirm: DELETE_TASK_CONFIRM,
		isOpen: () => props.open,
		isLoading: () => props.loading,
		row: () => props.task,
		remove: commands.remove,
		error: commands.failure.error,
		create: {
			can: () => form.fields.title.value().trim() !== "",
			disabledReason: () => "Add a title first",
			run: createTask,
		},
	});
	return {
		actions,
		failure: commands.failure,
		form,
		saves,
		draft,
		updateTask: useTaskUpdate(),
	};
}

export function TaskSheet(props: TaskSheetProps): JSX.Element {
	function isEdit() {
		return props.task !== undefined;
	}
	const { actions, failure, form, saves, draft, updateTask } =
		createTaskSheet(props, isEdit);
	const boardLevel = useBoardLevel();
	const projects = useProjects();

	// Focused when the sheet opens.
	let titleElement: HTMLInputElement | undefined;

	return (
		<Sheet.Root
			open={props.open}
			prebuild={props.prebuild}
			morphId={props.task?._id}
			{...draft.sheet}
			saveTracker={saves}
			initialFocusEl={() => titleElement ?? null}
		>
			<actions.Keys />
			<EntitySheetHeader
				title={props.task?.title ?? "New task"}
				loading={props.loading}
				nav={props.nav}
				saveStatus={isEdit() && !props.loading}
				viewKey={rowViewKey(taskEntity, props.task)}
			>
				<Show when={props.task} keyed>
					{(task) => (
						<RowActionButton action={actions.remove} row={task} />
					)}
				</Show>
			</EntitySheetHeader>
			<Sheet.Skeleton>
				<TaskFieldsPlaceholder />
			</Sheet.Skeleton>
			<Sheet.Body loading={props.loading}>
				<Show
					when={props.task?._id}
					fallback={
						<>
							<TaskRows
								fields={form.fields}
								resetKey={undefined}
								people={boardLevel.data() ?? []}
								projects={projects.data() ?? []}
								onInput={form.onInput}
								setTitleElement={(element) => {
									titleElement = element;
								}}
							/>
							<InlineError message={failure.error()} />
						</>
					}
				>
					{(id) => (
						<TaskSavedFields
							id={id}
							task={() => props.task}
							update={(args) => updateTask.mutate(args)}
							isOpen={() => props.open}
							formError={failure.error}
							people={boardLevel.data() ?? []}
							projects={projects.data() ?? []}
							setTitleElement={(element) => {
								titleElement = element;
							}}
						/>
					)}
				</Show>
				<HistorySection table="tasks" id={props.task?._id} />
			</Sheet.Body>
			<SheetCreateFooter
				create={actions.create}
				isCreating={!props.loading && !isEdit()}
			/>
		</Sheet.Root>
	);
}
