import {
	type CommitResult,
	type FieldInputEvent,
	Input,
} from "@j-os/design-system";
import { type Accessor, type JSX, Show } from "solid-js";

import type { Id } from "../../../../convex/_generated/dataModel";
import { NAME_MAX, TEXT_MAX } from "../../../../convex/lib/validate.ts";
import { PersonSelect } from "../../../shared/components/PersonSelect.tsx";
import { heldNameOf } from "../../../shared/entity/cardEntry.ts";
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
import type { Person, Project, ProjectPatch } from "../data/tasksData.tsx";
import { projectFields } from "../fields.ts";

import { DateField } from "./fields/DateField.tsx";
import {
	datesOf,
	dragDates,
	type ProjectDates,
	projectDatesPatch,
} from "./projectDates.ts";
import styles from "./ProjectSheet.module.scss";
import { ReadTitle } from "./ReadTitle.tsx";
import { SheetDescriptionRow } from "./SheetDescriptionRow.tsx";
import { dateTextOf } from "./taskTextValues.ts";

/** The project's fields as the rows show and commit them. A saved project
 *  binds them to its row; a create form binds them to local state. */
export type ProjectRowFields = {
	name: SyncedField<string, Id<"projects">>;
	leaderId: SyncedField<Id<"people"> | null, Id<"projects">>;
	startDate: SyncedField<number | null, Id<"projects">>;
	endDate: SyncedField<number | null, Id<"projects">>;
	description: SyncedField<string | null, Id<"projects">>;
};

/** The fields a project's rows show, by the record's schema names. */
export type ProjectField =
	| "name"
	| "leaderId"
	| "startDate"
	| "endDate"
	| "description";

/** The leader's copy when no leader is held: the picker's placeholder. */
const NO_LEADER = "No leader";

/** The leader and the start and end dates: the rows a project's detail shows. */
function ProjectDetailRows(props: {
	fields: ProjectRowFields;
	resetKey: Id<"projects"> | undefined;
	people: Person[];
	mode: CardMode<ProjectField>;
	names: Readonly<Record<string, string>>;
}): JSX.Element {
	return (
		<>
			<ModeRow
				mode={props.mode}
				name="leaderId"
				title={{ field: projectFields.leaderId }}
				field={props.fields.leaderId}
			>
				{(field, isLocked) => (
					<Show
						when={!isLocked}
						fallback={
							<span>
								{heldNameOf(props.names, field.value()) ??
									NO_LEADER}
							</span>
						}
					>
						<PersonSelect
							label={projectFields.leaderId.label}
							people={props.people}
							value={field.value()}
							placeholder="No leader"
							allowClearing
							resetKey={props.resetKey}
							onCommit={(id, key) => field.commit(id, key)}
						/>
					</Show>
				)}
			</ModeRow>

			<ModeRow
				mode={props.mode}
				name="startDate"
				title={{ field: projectFields.startDate }}
				field={props.fields.startDate}
			>
				{(field, isLocked) => (
					<Show
						when={!isLocked}
						fallback={<span>{dateTextOf(field.value())}</span>}
					>
						<DateField
							label={projectFields.startDate.label}
							value={field.value()}
							resetKey={props.resetKey}
							onCommit={(ms, key) => field.commit(ms, key)}
						/>
					</Show>
				)}
			</ModeRow>

			<ModeRow
				mode={props.mode}
				name="endDate"
				title={{ field: projectFields.endDate }}
				field={props.fields.endDate}
			>
				{(field, isLocked) => (
					<Show
						when={!isLocked}
						fallback={<span>{dateTextOf(field.value())}</span>}
					>
						<DateField
							label={projectFields.endDate.label}
							value={field.value()}
							resetKey={props.resetKey}
							onCommit={(ms, key) => field.commit(ms, key)}
						/>
					</Show>
				)}
			</ModeRow>
		</>
	);
}

/** The name row: an input, or the name as text. */
function NameRow(props: {
	fields: ProjectRowFields;
	mode: CardMode<ProjectField>;
	resetKey: Id<"projects"> | undefined;
	onInput?:
		| ((name: "name" | "description", text: string) => void)
		| undefined;
}): JSX.Element {
	return (
		<Show when={isShown(modeOf(props.mode), "name")}>
			<ModeValue
				mode={modeOf(props.mode)}
				name="name"
				label="Name"
				field={props.fields.name}
			>
				{(field, isLocked, isLabelHidden) => (
					<Show
						when={!isLocked}
						fallback={
							<ReadTitle
								label="Name"
								labelHidden={isLabelHidden}
								value={field.value()}
							/>
						}
					>
						<Input
							label="Name"
							maxLength={NAME_MAX}
							required
							class={styles.nameInput}
							placeholder="Project name"
							value={field.value()}
							resetKey={props.resetKey}
							onCommit={(value, key) => field.commit(value, key)}
							onInput={(
								event: FieldInputEvent<HTMLInputElement>
							) => {
								props.onInput?.(
									"name",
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

/** The project's editable rows, in order: name, leader, start and end,
 *  description. `onInput` hears each keystroke in a text field. `mode` shows
 *  only the fields it names, read-only (the CLI card); edit is the default. */
export function ProjectRows(props: {
	fields: ProjectRowFields;
	resetKey: Id<"projects"> | undefined;
	people: Person[];
	mode?: CardMode<ProjectField>;
	/** The display names a held record carries, by id. The read and cli text views use them. */
	names?: Readonly<Record<string, string>>;
	onInput?:
		| ((name: "name" | "description", text: string) => void)
		| undefined;
}): JSX.Element {
	return (
		<>
			<NameRow
				fields={props.fields}
				mode={modeOf(props.mode)}
				resetKey={props.resetKey}
				onInput={props.onInput}
			/>

			<ProjectDetailRows
				fields={props.fields}
				resetKey={props.resetKey}
				people={props.people}
				mode={modeOf(props.mode)}
				names={props.names ?? {}}
			/>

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
							labelHidden={isLabelHidden}
							readOnly={isLocked}
							resetKey={props.resetKey}
							maxLength={TEXT_MAX}
							onInput={(text: string) => {
								props.onInput?.("description", text);
							}}
						/>
					)}
				</ModeValue>
			</Show>
		</>
	);
}

/** The rows of an existing project. Mounted only while a row exists, so each
 *  save names its row (`id`). The dates are computed from the row a date
 *  edit began on, not from whichever row is shown now. */
export function ProjectSavedFields(props: {
	id: Accessor<Id<"projects">>;
	project: Accessor<Project | undefined>;
	projects: () => Project[];
	update: (args: { id: Id<"projects"> } & ProjectPatch) => Promise<unknown>;
	isOpen: Accessor<boolean>;
	formError: Accessor<string | null>;
	people: Person[];
}): JSX.Element {
	const { patch, error } = createEntityPatch<ProjectPatch, Id<"projects">>({
		key: () => props.id(),
		write: (rowId, change) => props.update({ id: rowId, ...change }),
		isOpen: () => props.isOpen(),
	});

	/** The dates the row `rowId` holds; undefined when that row is gone. */
	function datesOfRow(rowId: Id<"projects">): ProjectDates | undefined {
		if (rowId === props.id()) return datesOf(props.project());
		const row = props.projects().find((project) => project._id === rowId);
		return row ? datesOf(row) : undefined;
	}

	/** Saves one date edit to the row it began on (`key`, else the open row).
	 *  `next` is computed from that row's own dates, so a drag and the patch
	 *  both use them. */
	function saveDates(
		key: Id<"projects"> | undefined,
		next: (base: ProjectDates) => ProjectDates
	): CommitResult {
		const rowId = key ?? props.id();
		const base = datesOfRow(rowId);
		if (base === undefined) return undefined;
		const change = projectDatesPatch(next(base), base);
		if (Object.keys(change).length === 0) return undefined;
		return patch(change, rowId);
	}

	const fields: ProjectRowFields = {
		name: {
			value: () => props.project()?.name ?? "",
			commit: (value, key) => patch({ name: value }, key),
		},
		leaderId: {
			value: () => props.project()?.leaderId ?? null,
			commit: (value, key) => patch({ leaderId: value }, key),
		},
		startDate: {
			value: () => props.project()?.startDate ?? null,
			commit: (ms, key) =>
				saveDates(key, (base) => dragDates(base, "start", ms)),
		},
		endDate: {
			value: () => props.project()?.endDate ?? null,
			commit: (ms, key) =>
				saveDates(key, (base) => dragDates(base, "end", ms)),
		},
		description: {
			value: () => props.project()?.description ?? null,
			commit: (value, key) => patch({ description: value }, key),
		},
	};

	return (
		<>
			<ProjectRows
				fields={fields}
				resetKey={props.id()}
				people={props.people}
			/>
			<InlineError message={error() ?? props.formError()} />
		</>
	);
}
