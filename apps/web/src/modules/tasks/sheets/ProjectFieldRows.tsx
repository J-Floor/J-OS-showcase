import {
	type CommitResult,
	type FieldInputEvent,
	Input,
	PropertyRow,
} from "@j-os/design-system";
import { type Accessor, type JSX } from "solid-js";

import type { Id } from "../../../../convex/_generated/dataModel";
import { NAME_MAX, TEXT_MAX } from "../../../../convex/lib/validate.ts";
import { PersonSelect } from "../../../shared/components/PersonSelect.tsx";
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
import { SheetDescriptionRow } from "./SheetDescriptionRow.tsx";

/** The project's fields as the rows show and commit them. A saved project
 *  binds them to its row; a create form binds them to local state. */
export type ProjectRowFields = {
	name: SyncedField<string, Id<"projects">>;
	leaderId: SyncedField<Id<"people"> | null, Id<"projects">>;
	startDate: SyncedField<number | null, Id<"projects">>;
	endDate: SyncedField<number | null, Id<"projects">>;
	description: SyncedField<string | null, Id<"projects">>;
};

/** The project's editable rows, in order: name, leader, start and end,
 *  description. `onInput` hears each keystroke in a text field. */
export function ProjectRows(props: {
	fields: ProjectRowFields;
	resetKey: Id<"projects"> | undefined;
	people: Person[];
	onInput?:
		| ((name: "name" | "description", text: string) => void)
		| undefined;
}): JSX.Element {
	return (
		<>
			<Input
				label="Name"
				maxLength={NAME_MAX}
				required
				class={styles.nameInput}
				placeholder="Project name"
				value={props.fields.name.value()}
				resetKey={props.resetKey}
				onCommit={(value, key) => props.fields.name.commit(value, key)}
				onInput={(event: FieldInputEvent<HTMLInputElement>) => {
					props.onInput?.("name", event.currentTarget.value);
				}}
			/>

			<PropertyRow field={projectFields.leaderId}>
				<PersonSelect
					label={projectFields.leaderId.label}
					people={props.people}
					value={props.fields.leaderId.value()}
					placeholder="No leader"
					allowClearing
					resetKey={props.resetKey}
					onCommit={(id, key) =>
						props.fields.leaderId.commit(id, key)
					}
				/>
			</PropertyRow>

			<PropertyRow field={projectFields.startDate}>
				<DateField
					label={projectFields.startDate.label}
					value={props.fields.startDate.value()}
					resetKey={props.resetKey}
					onCommit={(ms, key) =>
						props.fields.startDate.commit(ms, key)
					}
				/>
			</PropertyRow>

			<PropertyRow field={projectFields.endDate}>
				<DateField
					label={projectFields.endDate.label}
					value={props.fields.endDate.value()}
					resetKey={props.resetKey}
					onCommit={(ms, key) => props.fields.endDate.commit(ms, key)}
				/>
			</PropertyRow>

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
