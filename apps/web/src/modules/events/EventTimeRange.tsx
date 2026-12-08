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
import { END_TIME_LABEL, START_TIME_LABEL } from "../../shared/eventTimes.ts";

import type { EventPatch, PatchEvent } from "./EventDetails.tsx";
import styles from "./EventSheet.module.scss";
import { eventFields } from "./fields.ts";

/** The zoned IXDTF source for an event's start/end. Required on the schema (the
 *  prod backfill populated every row and `createEvent` always writes both), so
 *  these are plain field reads — named for the call sites that compose/display
 *  them below. */
function startLocal(event: Doc<"events">): string {
	return event.startsAtLocal;
}
function endLocal(event: Doc<"events">): string {
	return event.endsAtLocal;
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

/** What differs between an event's start and its end: where its zoned value
 *  lives, the patch that writes it, and the other end it may not cross. */
const BOUNDARIES = {
	start: {
		field: eventFields.startsAt,
		timeLabel: START_TIME_LABEL,
		local: startLocal,
		patch: (local: string): EventPatch => ({ startsAtLocal: local }),
		isAllowed: (composed: ZonedValue, event: Doc<"events">): boolean =>
			composed.utc <= event.endsAt,
		crossing: "Starts after the end.",
	},
	end: {
		field: eventFields.endsAt,
		timeLabel: END_TIME_LABEL,
		local: endLocal,
		patch: (local: string): EventPatch => ({ endsAtLocal: local }),
		isAllowed: (composed: ZonedValue, event: Doc<"events">): boolean =>
			composed.utc >= event.startsAt,
		crossing: "Ends before the start.",
	},
};

/** Saves one picker's complete value, composed from the base event. */
type BoundaryCommit = (
	key: Id<"events"> | undefined,
	picker: "date" | "time",
	compose: (base: Doc<"events">) => ZonedValue
) => CommitResult;

/** The date and time pickers of one end of the range, editing `props.boundary`'s
 *  value. A refused pick shows its message on the picker that was refused. */
function EventBoundaryPickers(props: {
	boundary: keyof typeof BOUNDARIES;
	event: Accessor<Doc<"events">>;
	crossing: Accessor<"date" | "time" | undefined>;
	onFocusIn: () => void;
	commit: BoundaryCommit;
}) {
	function boundary() {
		return BOUNDARIES[props.boundary];
	}
	function local(): string {
		return boundary().local(props.event());
	}
	return (
		<div
			class={styles.fieldRow}
			onFocusIn={() => {
				props.onFocusIn();
			}}
		>
			<DatePicker
				label={boundary().field.label}
				labelHidden
				required
				resetKey={props.event()._id}
				invalid={props.crossing() === "date"}
				errorText={boundary().crossing}
				value={zonedDate(local())}
				onCommit={(iso, key) =>
					props.commit(key, "date", (base) =>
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
				resetKey={props.event()._id}
				invalid={props.crossing() === "time"}
				errorText={boundary().crossing}
				value={zonedTime(local())}
				onCommit={(time, key) =>
					props.commit(key, "time", (base) =>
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

/** One end of an event's time range: its zoned date and time, editable while
 *  the sheet is. A complete value that would put the start after the end (or
 *  the end before the start) is refused: the picker reverts and says why. */
export function EventBoundaryRow(props: {
	boundary: keyof typeof BOUNDARIES;
	event: Accessor<Doc<"events">>;
	isEditing: Accessor<boolean>;
	onPatch: PatchEvent;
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
	function local(): string {
		return boundary().local(props.event());
	}
	/** Saves a complete value composed from `compose`'s base event: the event
	 *  the edit was for (`key`), not whichever one is on screen now. */
	function commit(
		key: Id<"events"> | undefined,
		picker: "date" | "time",
		compose: (base: Doc<"events">) => ZonedValue
	): CommitResult {
		const base = editBase(props.event(), key, editedFrom);
		const composed = compose(base);
		if (!boundary().isAllowed(composed, base)) {
			setCrossing(picker);
			return err({ message: boundary().crossing });
		}
		setCrossing(undefined);
		return props.onPatch(boundary().patch(composed.local), key);
	}
	return (
		<PropertyRow field={boundary().field}>
			<Show
				when={props.isEditing()}
				fallback={<span>{formatZoned(local())}</span>}
			>
				<EventBoundaryPickers
					boundary={props.boundary}
					event={props.event}
					crossing={crossing}
					onFocusIn={() => {
						editedFrom = props.event();
					}}
					commit={commit}
				/>
			</Show>
		</PropertyRow>
	);
}
