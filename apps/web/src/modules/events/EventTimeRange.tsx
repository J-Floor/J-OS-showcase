import {
	type CommitResult,
	DatePicker,
	PropertyRow,
	TimePicker,
} from "@j-os/design-system";
import { err } from "neverthrow";
import {
	type Accessor,
	createEffect,
	createSignal,
	type JSX,
	on,
	Show,
	untrack,
} from "solid-js";

import type { Doc, Id } from "../../../convex/_generated/dataModel";
import {
	SITE_TIMEZONE,
	type ZonedValue,
	composeZoned,
	formatZoned,
	zonedDate,
	zonedTime,
} from "../../../convex/lib/time.ts";
import {
	type CardMode,
	isShown,
	ModeValue,
	modeOf,
} from "../../shared/entity/cardMode.tsx";
import { END_TIME_LABEL, START_TIME_LABEL } from "../../shared/eventTimes.ts";
import type { SyncedField } from "../../shared/syncedField.ts";

import type { EventPatch, PatchEvent } from "./EventDetails.tsx";
import type { EventField, EventValues } from "./EventRows.tsx";
import styles from "./EventSheet.module.scss";
import { eventFields } from "./fields.ts";

/** What differs between an event's start and its end: where its zoned value
 *  lives, the patch that writes it, and the other end it may not cross. */
const BOUNDARIES = {
	start: {
		name: "startsAtLocal",
		field: eventFields.startsAt,
		timeLabel: START_TIME_LABEL,
		local: (event: Doc<"events">): string => event.startsAtLocal,
		patch: (local: string): EventPatch => ({ startsAtLocal: local }),
		isAllowed: (composed: ZonedValue, event: Doc<"events">): boolean =>
			composed.utc <= event.endsAt,
		crossing: "Starts after the end.",
	},
	end: {
		name: "endsAtLocal",
		field: eventFields.endsAt,
		timeLabel: END_TIME_LABEL,
		local: (event: Doc<"events">): string => event.endsAtLocal,
		patch: (local: string): EventPatch => ({ endsAtLocal: local }),
		isAllowed: (composed: ZonedValue, event: Doc<"events">): boolean =>
			composed.utc >= event.startsAt,
		crossing: "Ends before the start.",
	},
} as const;

/** A boundary's value as the sheet shows it while not editing: nothing when the event holds none. */
function boundaryText(local: string | null | undefined): JSX.Element {
	return (
		<Show when={local}>
			{(value) => <span>{formatZoned(value())}</span>}
		</Show>
	);
}

/** Whether a row's values are a saved event: the commit path needs the whole document. */
function isSaved(values: EventValues): values is Doc<"events"> {
	return (
		values._id !== undefined &&
		values.startsAt !== undefined &&
		values.endsAt !== undefined &&
		values.startsAtLocal !== undefined &&
		values.endsAtLocal !== undefined
	);
}

/** The event a write is for. A write for the event on screen uses it; a
 *  write for another event (a dirty edit flushed after the sheet moved on)
 *  uses the event the edit began on, so it keeps that event's own times. */
export function editBase(
	shown: Doc<"events">,
	key: Id<"events"> | undefined,
	editedFrom: Doc<"events"> | undefined
): Doc<"events"> {
	if (key === undefined || key === shown._id) return shown;
	return editedFrom ?? shown;
}

/** Saves one picker's complete value, composed from the base event. */
type BoundaryCommit = (
	key: Id<"events"> | undefined,
	picker: "date" | "time",
	compose: (base: Doc<"events">) => ZonedValue
) => CommitResult;

/** The date and time pickers of one end of the range. A refused pick shows its message on the
 *  picker that was refused. */
function EventBoundaryPickers(props: {
	boundary: keyof typeof BOUNDARIES;
	local: string | null | undefined;
	resetKey: Id<"events"> | undefined;
	crossing?: Accessor<"date" | "time" | undefined>;
	onFocusIn?: () => void;
	commit?: BoundaryCommit;
}) {
	function boundary() {
		return BOUNDARIES[props.boundary];
	}
	return (
		<div
			class={styles.fieldRow}
			onFocusIn={() => {
				props.onFocusIn?.();
			}}
		>
			<DatePicker
				label={boundary().field.label}
				labelHidden
				required
				resetKey={props.resetKey}
				invalid={props.crossing?.() === "date"}
				errorText={boundary().crossing}
				value={
					typeof props.local === "string"
						? zonedDate(props.local)
						: null
				}
				onCommit={(iso, key) =>
					props.commit?.(key, "date", (base) =>
						composeZoned(
							iso,
							zonedTime(untrack(boundary).local(base)),
							SITE_TIMEZONE
						)
					)
				}
			/>
			<TimePicker
				label={boundary().timeLabel}
				required
				resetKey={props.resetKey}
				invalid={props.crossing?.() === "time"}
				errorText={boundary().crossing}
				value={
					typeof props.local === "string"
						? zonedTime(props.local)
						: null
				}
				onCommit={(time, key) =>
					props.commit?.(key, "time", (base) =>
						composeZoned(
							zonedDate(untrack(boundary).local(base)),
							time,
							SITE_TIMEZONE
						)
					)
				}
			/>
		</div>
	);
}

/** One end's editable pickers. They refuse a complete value that would cross the other end, and
 *  revert and say why. They save the event the edit began on. */
function EditBoundaryPickers(props: {
	boundary: keyof typeof BOUNDARIES;
	event: Accessor<EventValues>;
	field: SyncedField<string | null>;
	onPatch: PatchEvent | undefined;
}) {
	/** The picker whose last complete value was refused, until a save goes through. */
	const [crossing, setCrossing] = createSignal<"date" | "time">();
	/** The event the open edit began on (recorded as focus enters the row), so
	 *  a write for it keeps its own times after the sheet moves to another. */
	let editedFrom: Doc<"events"> | undefined;
	createEffect(
		on(
			() => props.event()._id,
			() => {
				setCrossing(undefined);
			},
			{ defer: true }
		)
	);
	function boundary() {
		return BOUNDARIES[props.boundary];
	}
	/** Saves a complete value composed from `compose`'s base event: the event
	 *  the edit was for (`key`), not whichever one is on screen now. */
	function commit(
		key: Id<"events"> | undefined,
		picker: "date" | "time",
		compose: (base: Doc<"events">) => ZonedValue
	): CommitResult {
		const saved = props.event();
		if (!isSaved(saved)) return err({ message: "The event is not saved." });
		const base = editBase(saved, key, editedFrom);
		const composed = compose(base);
		if (!boundary().isAllowed(composed, base)) {
			setCrossing(picker);
			return err({ message: boundary().crossing });
		}
		setCrossing(undefined);
		return props.onPatch?.(boundary().patch(composed.local), key);
	}
	return (
		<EventBoundaryPickers
			boundary={props.boundary}
			local={props.field.value()}
			resetKey={props.event()._id}
			crossing={crossing}
			onFocusIn={() => {
				const saved = props.event();
				if (isSaved(saved)) editedFrom = saved;
			}}
			commit={commit}
		/>
	);
}

/** One end of an event's time range. On the sheet it is editable while `isEditing`; otherwise, and
 *  in read and cli modes, it shows the value as text. */
export function EventBoundaryRow(props: {
	boundary: keyof typeof BOUNDARIES;
	event: Accessor<EventValues>;
	mode?: CardMode<EventField> | undefined;
	isEditing?: Accessor<boolean> | undefined;
	onPatch?: PatchEvent | undefined;
}) {
	function isEditing(): boolean {
		return props.isEditing?.() ?? false;
	}
	function name(): "startsAtLocal" | "endsAtLocal" {
		return BOUNDARIES[props.boundary].name;
	}
	return (
		<Show when={isShown(modeOf(props.mode), name())}>
			<PropertyRow field={BOUNDARIES[props.boundary].field}>
				<Show
					when={modeOf(props.mode).kind !== "edit" || isEditing()}
					fallback={boundaryText(props.event()[name()])}
				>
					<ModeValue
						mode={modeOf(props.mode)}
						name={name()}
						field={{
							value: () => props.event()[name()] ?? null,
							commit: () => {},
						}}
					>
						{(field, isLocked) => (
							<Show
								when={!isLocked}
								fallback={boundaryText(field.value())}
							>
								<EditBoundaryPickers
									boundary={props.boundary}
									event={props.event}
									field={field}
									onPatch={props.onPatch}
								/>
							</Show>
						)}
					</ModeValue>
				</Show>
			</PropertyRow>
		</Show>
	);
}
