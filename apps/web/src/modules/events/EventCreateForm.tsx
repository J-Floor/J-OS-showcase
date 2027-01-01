import { DatePicker, Input, TimePicker } from "@j-os/design-system";
import { useMutation } from "convex-solidjs";
import { createSignal } from "solid-js";

import { api } from "../../../convex/_generated/api";
import { normalizeLocation } from "../../../convex/lib/events/location.ts";
import {
	SITE_TIMEZONE,
	type ZonedValue,
	composeZoned,
} from "../../../convex/lib/time.ts";
import { NAME_MAX } from "../../../convex/lib/validate.ts";
import { call } from "../../lib/call.ts";
import { ActionForm } from "../../shared/actions/ActionForm.tsx";
import {
	CREATE_TARGET,
	type ActionDescriptor,
	type CreateTarget,
	type SettledAction,
} from "../../shared/actions/shortcuts.ts";
import { createActionError } from "../../shared/createActionError.ts";
import {
	DEFAULT_START_TIME,
	END_OF_DAY_TIME,
	END_TIME_LABEL,
	MISSING_FIELDS_REASON,
	START_AFTER_END_REASON,
	START_TIME_LABEL,
} from "../../shared/eventTimes.ts";
import { InlineError } from "../../shared/InlineError.tsx";

import styles from "./EventSheet.module.scss";

/**
 * Composes the create form's date + time fields into Zurich-zoned instants,
 * or `null` while either date is unset.
 */
function composeRange(
	startDate: string | null,
	endDate: string | null,
	startTime: string,
	endTime: string
): { start: ZonedValue; end: ZonedValue } | null {
	if (startDate === null || endDate === null) return null;
	return {
		start: composeZoned(startDate, startTime, SITE_TIMEZONE),
		end: composeZoned(endDate, endTime, SITE_TIMEZONE),
	};
}

/**
 * The create form's state: its fields, and the mutation that submits it.
 * `onCreated` runs after the event is created.
 */
export function createEventCreateForm(options: { onCreated: () => void }) {
	const createEvent = useMutation(api.events.createEvent);
	const [name, setName] = createSignal("");
	const [location, setLocation] = createSignal("");
	const [startsAt, setStartsAt] = createSignal<string | null>(null);
	const [endsAt, setEndsAt] = createSignal<string | null>(null);
	const [startTime, setStartTime] = createSignal(DEFAULT_START_TIME);
	const [endTime, setEndTime] = createSignal(END_OF_DAY_TIME);
	const { error, trackResult, clear } = createActionError();

	function composedRange() {
		return composeRange(startsAt(), endsAt(), startTime(), endTime());
	}

	/** Creates the event; `refused` when the form is not ready or the server
	 * said no (the form shows why). */
	async function submit(): Promise<SettledAction> {
		const range = composedRange();
		if (
			name().trim() === "" ||
			range === null ||
			range.start.utc > range.end.utc
		)
			return { refused: true };
		const normalizedLocation = normalizeLocation(location());
		const result = await trackResult(
			call(
				createEvent.mutateAsync({
					name: name().trim(),
					startsAtLocal: range.start.local,
					endsAtLocal: range.end.local,
					...(normalizedLocation !== undefined && {
						location: normalizedLocation,
					}),
				}),
				"Could not create the event."
			)
		);
		if (result.isErr()) return { refused: true };
		options.onCreated();
		return { refused: false };
	}

	return {
		name,
		setName,
		location,
		setLocation,
		startsAt,
		setStartsAt,
		endsAt,
		setEndsAt,
		startTime,
		setStartTime,
		endTime,
		setEndTime,
		error,
		submit,
		/** A fresh, empty create form. */
		reset() {
			setName("");
			setLocation("");
			setStartsAt(null);
			setEndsAt(null);
			setStartTime(DEFAULT_START_TIME);
			setEndTime(END_OF_DAY_TIME);
			clear();
		},
		canSubmit(): boolean {
			if (name().trim() === "") return false;
			const range = composedRange();
			return range !== null && range.start.utc <= range.end.utc;
		},
		/**
		 * The create button's disabled explanation. `canSubmit` returns
		 * false both when name/dates are missing AND when a fully-specified
		 * start/end is inverted (start after end) — those need distinct
		 * copy, or the missing-fields message reads as false once both
		 * dates are set.
		 */
		disabledReason(): string {
			if (name().trim() === "") return MISSING_FIELDS_REASON;
			const range = composedRange();
			if (range === null) return MISSING_FIELDS_REASON;
			return range.start.utc > range.end.utc
				? START_AFTER_END_REASON
				: MISSING_FIELDS_REASON;
		},
	};
}

export type EventCreateFormState = ReturnType<typeof createEventCreateForm>;

/** The name and start/end fields for a new event. Enter in a field runs
 *  `create`, as the footer's button and its key do. */
export function EventCreateForm(props: {
	form: EventCreateFormState;
	create: ActionDescriptor<CreateTarget>;
}) {
	return (
		<ActionForm
			class={styles.form}
			action={props.create}
			target={CREATE_TARGET}
		>
			<Input
				label="Name"
				maxLength={NAME_MAX}
				required
				value={props.form.name()}
				onInput={(event) => {
					props.form.setName(event.currentTarget.value);
				}}
			/>
			<div class={styles.fieldRow}>
				<DatePicker
					label="Starts"
					value={props.form.startsAt()}
					onValueChange={props.form.setStartsAt}
				/>
				<TimePicker
					label={START_TIME_LABEL}
					value={props.form.startTime()}
					onValueChange={(value) => {
						props.form.setStartTime(value ?? DEFAULT_START_TIME);
					}}
				/>
			</div>
			<div class={styles.fieldRow}>
				<DatePicker
					label="Ends"
					value={props.form.endsAt()}
					onValueChange={props.form.setEndsAt}
				/>
				<TimePicker
					label={END_TIME_LABEL}
					value={props.form.endTime()}
					onValueChange={(value) => {
						props.form.setEndTime(value ?? END_OF_DAY_TIME);
					}}
				/>
			</div>
			<p class={styles.hint}>
				Times are Europe/Zurich (the space), wherever you're editing
				from.
			</p>
			<Input
				label="Location"
				maxLength={NAME_MAX}
				placeholder="J floor (default)"
				value={props.form.location()}
				onInput={(event) => {
					props.form.setLocation(event.currentTarget.value);
				}}
			/>
			<InlineError message={props.form.error()} />
		</ActionForm>
	);
}
