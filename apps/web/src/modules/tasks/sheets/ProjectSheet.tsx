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
import { dateToIso } from "../../../shared/time.ts";
import type { SheetOpenProps } from "../../../shared/types.ts";
import { rowViewKey } from "../../../shared/views/viewKey.ts";
import { isoToMs } from "../data/taskHelpers.ts";
import type { Project, Task } from "../data/tasksData.tsx";
import {
	useProjectActions,
	useProjects,
	useProjectUpdate,
	useTasks,
} from "../data/tasksData.tsx";
import { projectEntity } from "../entity.ts";
import { projectFields } from "../fields.ts";

import { type ProjectDates, dragDates } from "./projectDates.ts";
import {
	ProjectRows,
	ProjectSavedFields,
	type ProjectRowFields,
} from "./ProjectFieldRows.tsx";
import { ProjectTasksSection, tasksOf } from "./ProjectTasksSection.tsx";

const DELETE_PROJECT_CONFIRM: ConfirmOptions = {
	title: "Delete project?",
	message: "Its tasks stay on the board, with no project.",
	confirmLabel: "Delete",
	tone: "danger",
};

// UTC-midnight ms for the local "today" — matches how dates are stored.
function todayMs(): number | null {
	return isoToMs(dateToIso(new Date())) ?? null;
}

/**
 * Placeholder field layout shown by `Sheet.Skeleton` while
 * `loading` is true — an open row whose data hasn't arrived yet. Shaped like
 * the loaded field list (mirrors `EventFieldsPlaceholder`); literal
 * "placeholder" text, never real or create-form copy.
 */
function ProjectFieldsPlaceholder() {
	return (
		<>
			<PropertyRow icon={ICONS.name} label="Name">
				<span>placeholder</span>
			</PropertyRow>
			<PropertyRow field={projectFields.leaderId}>
				<span>placeholder</span>
			</PropertyRow>
			<PropertyRow field={projectFields.startDate}>
				<span>placeholder</span>
			</PropertyRow>
			<PropertyRow field={projectFields.endDate}>
				<span>placeholder</span>
			</PropertyRow>
			<PropertyRow icon={ICONS.description} label="Description">
				<span>placeholder</span>
			</PropertyRow>
		</>
	);
}

type ProjectSheetProps = SheetOpenProps & {
	project?: Project | undefined;
	/** Create-mode date prefill (e.g. from dragging the timeline's "New" row). */
	initialStart?: number | undefined;
	initialEnd?: number | undefined;
	/** What a create sheet opens out of when nothing was just clicked (a
	 *  range dragged on the timeline). */
	morphFrom?: () => HTMLElement | null;
	/** What a click on one of the project's tasks does. */
	onTaskClick: (task: Task) => void;
	/** True when the sheet is open for a real row (`requestedId()` set) whose
	 *  data hasn't loaded yet — distinct from create, where there is no id at
	 *  all. Wins over `project` (which is undefined in both states). */
	loading?: boolean | undefined;
	nav?: SheetNavState | undefined;
};

/** A create form's start and end: the dragged-range prefill if given, else
 *  today's start with no end. */
function initialDates(props: ProjectSheetProps): ProjectDates {
	return {
		start: props.initialStart ?? todayMs(),
		end: props.initialEnd ?? null,
	};
}

/** The create form's values, each a local field: nothing is written until
 *  Create. The form starts over each time the sheet opens. */
function createProjectForm(props: ProjectSheetProps) {
	const local = createLocalForm(() => (props.open ? true : undefined));
	const name = local.field(() => "");
	const leaderId = local.field<Id<"people"> | null>(() => null);
	const dates = local.field<ProjectDates>(() => initialDates(props));
	const description = local.field<string | null>(() => null);

	const fields: ProjectRowFields = {
		name: name.field,
		leaderId: leaderId.field,
		// Start and end move together: one edit, one set of the form's dates.
		startDate: {
			value: () => dates.value().start,
			commit: (ms) => {
				dates.set(dragDates(dates.value(), "start", ms));
			},
		},
		endDate: {
			value: () => dates.value().end,
			commit: (ms) => {
				dates.set(dragDates(dates.value(), "end", ms));
			},
		},
		description: description.field,
	};

	return {
		fields,
		/** A keystroke in a text field: the Create button follows it. */
		onInput: (field: "name" | "description", text: string) => {
			if (field === "name") name.set(text);
			else description.set(text);
		},
	};
}

/** The sheet's create and delete, the create form, and the failure they
 *  report through. */
function createProjectSheet(props: ProjectSheetProps, isEdit: () => boolean) {
	const saves = createSaveTracker();
	const commands = createEntityCommands({
		id: () => props.project?._id,
		actions: useProjectActions(),
		onClose: () => {
			draft.onOpenChange(false);
		},
	});
	const form = createProjectForm(props);
	const draft = createEntityDraft(props, isEdit, form.fields, "new project");

	async function createProject() {
		const { fields } = form;
		if (!fields.name.value().trim()) return;
		await commands.create({
			name: fields.name.value(),
			leaderId: fields.leaderId.value(),
			startDate: fields.startDate.value(),
			endDate: fields.endDate.value(),
			description: fields.description.value(),
		});
	}

	const actions = createSheetActions<Project>({
		scope: "project-sheet",
		noun: "project",
		confirm: DELETE_PROJECT_CONFIRM,
		isOpen: () => props.open,
		isLoading: () => props.loading,
		row: () => props.project,
		remove: commands.remove,
		error: commands.failure.error,
		create: {
			can: () => form.fields.name.value().trim() !== "",
			disabledReason: () => "Add a name first",
			run: createProject,
		},
	});
	return {
		actions,
		failure: commands.failure,
		form,
		saves,
		draft,
		updateProject: useProjectUpdate(),
	};
}

/** The project's tasks, then its History: the sections below its fields. The
 *  task list is for a saved project only. */
function ProjectRelated(props: {
	project: ProjectSheetProps["project"];
	tasks: Parameters<typeof ProjectTasksSection>[0]["tasks"];
	projects: Parameters<typeof ProjectTasksSection>[0]["projects"];
	onTaskClick: Parameters<typeof ProjectTasksSection>[0]["onTaskClick"];
}): JSX.Element {
	return (
		<>
			<Show when={props.project}>
				<ProjectTasksSection
					tasks={props.tasks}
					projects={props.projects}
					onTaskClick={props.onTaskClick}
				/>
			</Show>
			<HistorySection table="projects" id={props.project?._id} />
		</>
	);
}

export function ProjectSheet(props: ProjectSheetProps): JSX.Element {
	function isEdit() {
		return props.project !== undefined;
	}
	const { actions, failure, form, saves, draft, updateProject } =
		createProjectSheet(props, isEdit);
	const boardLevel = useBoardLevel();
	const projects = useProjects();
	const tasks = useTasks();

	return (
		<Sheet.Root
			open={props.open}
			prebuild={props.prebuild}
			{...draft.sheet}
			saveTracker={saves}
			morphId={props.project?._id}
			morphFrom={props.morphFrom}
		>
			<actions.Keys />
			<EntitySheetHeader
				title={props.project?.name ?? "New project"}
				loading={props.loading}
				nav={props.nav}
				saveStatus={isEdit() && !props.loading}
				viewKey={rowViewKey(projectEntity, props.project)}
			>
				<Show when={props.project} keyed>
					{(project) => (
						<RowActionButton
							action={actions.remove}
							row={project}
						/>
					)}
				</Show>
			</EntitySheetHeader>
			<Sheet.Skeleton>
				<ProjectFieldsPlaceholder />
			</Sheet.Skeleton>
			<Sheet.Body loading={props.loading}>
				<Show
					when={props.project?._id}
					fallback={
						<>
							<ProjectRows
								fields={form.fields}
								resetKey={undefined}
								people={boardLevel.data() ?? []}
								onInput={form.onInput}
							/>
							<InlineError message={failure.error()} />
						</>
					}
				>
					{(id) => (
						<ProjectSavedFields
							id={id}
							project={() => props.project}
							projects={() => projects.data() ?? []}
							update={(args) => updateProject.mutate(args)}
							isOpen={() => props.open}
							formError={failure.error}
							people={boardLevel.data() ?? []}
						/>
					)}
				</Show>

				<ProjectRelated
					project={props.project}
					tasks={tasksOf(props.project, tasks.data())}
					projects={projects.data() ?? []}
					onTaskClick={props.onTaskClick}
				/>
			</Sheet.Body>
			<SheetCreateFooter
				create={actions.create}
				isCreating={!props.loading && !isEdit()}
			/>
		</Sheet.Root>
	);
}
