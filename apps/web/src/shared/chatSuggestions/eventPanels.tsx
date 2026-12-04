import {
	DatePicker,
	Input,
	PropertyRow,
	TextArea,
	TimePicker,
} from "@j-os/design-system";
import { A } from "@solidjs/router";
import { Show, createSignal, untrack } from "solid-js";

import {
	SITE_TIMEZONE,
	composeZoned,
	formatZoned,
	zonedDate,
	zonedTime,
} from "../../../convex/lib/time.ts";
import { DESCRIPTION_MAX, NAME_MAX } from "../../../convex/lib/validate.ts";
import {
	DEFAULT_START_TIME,
	END_OF_DAY_TIME,
	END_TIME_LABEL,
	MISSING_FIELDS_REASON,
	START_AFTER_END_REASON,
	START_TIME_LABEL,
} from "../eventTimes.ts";
import { ICONS } from "../icons.ts";

import { EventSuggestionBadges } from "./EventSuggestionBadges.tsx";
import { ReviewBody, ReviewFooter, type PanelProps } from "./reviewParts.tsx";
import { canApproveEvent } from "./suggestionFields.ts";
import styles from "./SuggestionSheet.module.scss";
import type { EventPayload } from "./summary.ts";

/** The date and time fields of one end of an event. */
function createZonedPair(local: string | undefined, fallbackTime: string) {
	const [date, setDate] = createSignal<string | null>(
		local === undefined ? null : zonedDate(local)
	);
	const [time, setTime] = createSignal(
		local === undefined ? fallbackTime : zonedTime(local)
	);
	return {
		date,
		setDate,
		time,
		setTime: (value: string | null) => {
			setTime(value ?? fallbackTime);
		},
		composed() {
			const chosen = date();
			return chosen === null
				? undefined
				: composeZoned(chosen, time(), SITE_TIMEZONE);
		},
	};
}

/** The new-event form's fields, seeded from what the chat suggested. */
function createNewEventForm(event: EventPayload) {
	const [name, setName] = createSignal(event.name);
	const start = createZonedPair(event.startsAtLocal, DEFAULT_START_TIME);
	const end = createZonedPair(event.endsAtLocal, END_OF_DAY_TIME);
	const [description, setDescription] = createSignal(
		event.place === undefined ? "" : `Place: ${event.place}`
	);
	return {
		name,
		setName,
		start,
		end,
		description,
		setDescription,
		/** Why Approve is not available yet, if it is not. */
		reason(): string | undefined {
			const from = start.composed();
			const to = end.composed();
			if (
				!canApproveEvent({
					name: name(),
					startsAtLocal: from?.local,
					endsAtLocal: to?.local,
				})
			)
				return MISSING_FIELDS_REASON;
			return from && to && from.utc > to.utc
				? START_AFTER_END_REASON
				: undefined;
		},
	};
}

type NewEventForm = ReturnType<typeof createNewEventForm>;

function NewEventFields(props: { form: NewEventForm }) {
	return (
		<div class={styles.form}>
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
					value={props.form.start.date()}
					onValueChange={props.form.start.setDate}
				/>
				<TimePicker
					label={START_TIME_LABEL}
					value={props.form.start.time()}
					onValueChange={props.form.start.setTime}
				/>
			</div>
			<div class={styles.fieldRow}>
				<DatePicker
					label="Ends"
					value={props.form.end.date()}
					onValueChange={props.form.end.setDate}
				/>
				<TimePicker
					label={END_TIME_LABEL}
					value={props.form.end.time()}
					onValueChange={props.form.end.setTime}
				/>
			</div>
			<p class={styles.hint}>
				Times are Europe/Zurich, wherever you're editing from.
			</p>
			<TextArea
				label="Description"
				maxLength={DESCRIPTION_MAX}
				value={props.form.description()}
				onInput={props.form.setDescription}
			/>
		</div>
	);
}

/** A new event the board can fix up and create. */
export function NewEventPanel(props: PanelProps<EventPayload>) {
	const form = createNewEventForm(untrack(() => props.payload()));
	function approve(): Promise<boolean> {
		const from = form.start.composed();
		const to = form.end.composed();
		if (!from || !to) return Promise.resolve(false);
		const text = form.description().trim();
		return props.actions.approveEvent({
			id: props.row()._id,
			name: form.name().trim(),
			startsAtLocal: from.local,
			endsAtLocal: to.local,
			...(text === "" ? {} : { description: text }),
		});
	}
	return (
		<>
			<ReviewBody
				row={props.row()}
				badges={<EventSuggestionBadges event={props.payload()} />}
			>
				<NewEventFields form={form} />
			</ReviewBody>
			<ReviewFooter
				row={props.row()}
				actions={props.actions}
				onDecided={props.onDecided}
				primary={{
					label: "Approve",
					run: approve,
					reason: form.reason(),
				}}
			/>
		</>
	);
}

/** A change to, or a cancellation of, an event: read-only, the board edits
 *  the event itself and then marks this done. */
export function ChangeEventPanel(props: PanelProps<EventPayload>) {
	return (
		<>
			<ReviewBody
				row={props.row()}
				badges={<EventSuggestionBadges event={props.payload()} />}
			>
				<PropertyRow icon={ICONS.name} label="Name">
					<span>{props.payload().name}</span>
				</PropertyRow>
				<Show when={props.payload().startsAtLocal}>
					{(local) => (
						<PropertyRow icon={ICONS.start} label="Starts">
							<span>{formatZoned(local())}</span>
						</PropertyRow>
					)}
				</Show>
				<Show when={props.payload().place}>
					{(place) => (
						<PropertyRow icon={ICONS.description} label="Place">
							<span>{place()}</span>
						</PropertyRow>
					)}
				</Show>
				<Show when={props.payload().matchedEventId}>
					{(eventId) => (
						<PropertyRow icon={ICONS.link} label="Looks like:">
							<A href={`/events?event=${eventId()}`}>
								Open the event
							</A>
						</PropertyRow>
					)}
				</Show>
			</ReviewBody>
			<ReviewFooter
				row={props.row()}
				actions={props.actions}
				onDecided={props.onDecided}
				primary={{
					label: "Mark done",
					run: () => props.actions.markDone({ id: props.row()._id }),
				}}
			/>
		</>
	);
}
