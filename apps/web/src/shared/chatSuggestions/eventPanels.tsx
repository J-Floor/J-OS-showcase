import {
	DatePicker,
	Input,
	PropertyRow,
	Switch,
	TextArea,
	TimePicker,
} from "@j-os/design-system";
import { createMemo, createSignal, Show, untrack } from "solid-js";

import { inputMessages } from "../../../convex/lib/errors/input.ts";
import { eventLink } from "../../../convex/lib/events/link.ts";
import {
	SITE_TIMEZONE,
	composeZoned,
	formatZoned,
	type ZonedValue,
	zonedDate,
	zonedTime,
} from "../../../convex/lib/time.ts";
import { eventSlideHtml } from "../../../convex/lib/tv/eventSlide.ts";
import {
	DESCRIPTION_MAX,
	EVENT_LINK_MAX,
	NAME_MAX,
} from "../../../convex/lib/validate.ts";
import { RecordLink } from "../entity/RecordLink.tsx";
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
import {
	PICTURE_UPLOADING_REASON,
	PictureField,
	createPictureField,
	type PictureChoice,
} from "./PictureField.tsx";
import { ReviewBody, ReviewFooter, type PanelProps } from "./reviewParts.tsx";
import { SLIDE_FONTS } from "./slideFonts.ts";
import { SlideSection } from "./SlideSection.tsx";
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

/** The description the form starts with: the chat's description, and the place on its own line after it. */
function descriptionOf(event: EventPayload): string {
	// An event read from its site is only suggested when it is at J floor: no need to say so.
	const place =
		event.place === undefined || event.foundOn !== undefined
			? undefined
			: `Place: ${event.place}`;
	if (event.description === undefined) return place ?? "";
	return place === undefined
		? event.description
		: `${event.description}\n${place}`;
}

/** The sign-up link: what the board typed, checked by the backend's own rule. */
function createEventLink(seed: string) {
	const [link, setLink] = createSignal(seed);
	const checked = createMemo(() => eventLink(link().trim()));
	return {
		link,
		setLink,
		linkUrl(): string | undefined {
			const outcome = checked();
			return outcome.isOk() ? outcome.value : undefined;
		},
		linkError(): string | undefined {
			const outcome = checked();
			return outcome.isErr()
				? inputMessages[outcome.error.type]
				: undefined;
		},
	};
}

/** The slide the approval would put on the TV, from the fields as they are typed, and the lines around it. `openedAt` is the one moment the event's state is read. */
function createEventSlide(fields: {
	name: () => string;
	description: () => string;
	showOnTv: () => boolean;
	from: () => ZonedValue | undefined;
	to: () => ZonedValue | undefined;
	picture: PictureChoice;
	linkUrl: () => string | undefined;
	openedAt: number;
}) {
	const slide = createMemo((): string | undefined => {
		const from = fields.from();
		const to = fields.to();
		if (!fields.showOnTv() || from === undefined || to === undefined)
			return;
		const text = fields.description().trim();
		const picture = fields.picture.shownUrl();
		const signUpUrl = fields.linkUrl();
		return eventSlideHtml(
			{
				name: fields.name().trim(),
				...(text === "" ? {} : { description: text }),
				startsAt: from.utc,
				endsAt: to.utc,
				startsAtLocal: from.local,
				endsAtLocal: to.local,
				...(picture === undefined ? {} : { picture }),
				fonts: SLIDE_FONTS,
				...(signUpUrl === undefined ? {} : { signUpUrl }),
			},
			fields.openedAt
		);
	});
	return {
		slide,
		/** The line where the preview would be, while a date is missing. */
		placeholder: (): string | undefined =>
			fields.showOnTv() && slide() === undefined
				? "Pick the date and times to see the slide."
				: undefined,
		untilLine: (): string | undefined => {
			if (!fields.showOnTv())
				return "Not on the TV. You can switch it on later in the event.";
			return slide() === undefined
				? undefined
				: "On the TV until the event is over.";
		},
	};
}

/** The new-event form's fields, seeded from what the chat suggested. The board's
 *  switch for the TV starts on. */
function createNewEventForm(
	event: EventPayload,
	picture: PictureChoice,
	openedAt: number
) {
	const [name, setName] = createSignal(event.name);
	const start = createZonedPair(event.startsAtLocal, DEFAULT_START_TIME);
	const end = createZonedPair(event.endsAtLocal, END_OF_DAY_TIME);
	const [description, setDescription] = createSignal(descriptionOf(event));
	const [showOnTv, setShowOnTv] = createSignal(true);
	const eventLinkField = createEventLink(event.link ?? "");
	const shown = createEventSlide({
		name,
		description,
		showOnTv,
		from: () => start.composed(),
		to: () => end.composed(),
		picture,
		linkUrl: () => eventLinkField.linkUrl(),
		openedAt,
	});
	return {
		name,
		setName,
		start,
		end,
		description,
		setDescription,
		...eventLinkField,
		showOnTv,
		setShowOnTv,
		picture,
		slide: shown.slide,
		placeholder: shown.placeholder,
		untilLine: shown.untilLine,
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
			if (from && to && from.utc > to.utc) return START_AFTER_END_REASON;
			const error = eventLinkField.linkError();
			if (error !== undefined) return error;
			return picture.isUploading() ? PICTURE_UPLOADING_REASON : undefined;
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
			<Input
				label="Sign-up link"
				maxLength={EVENT_LINK_MAX}
				value={props.form.link()}
				invalid={props.form.linkError() !== undefined}
				errorText={props.form.linkError()}
				onInput={(event) => {
					props.form.setLink(event.currentTarget.value);
				}}
			/>
			<PictureField label="Picture" picture={props.form.picture} />
		</div>
	);
}

/** A new event the board can fix up and create, with its slide for the TV. */
export function NewEventPanel(props: PanelProps<EventPayload>) {
	const picture = createPictureField(() => props.row());
	const form = createNewEventForm(
		untrack(() => props.payload()),
		picture,
		Date.now()
	);
	// oxlint-disable-next-line solid-reactivity -- handed over once, at setup; the guard reads it live
	props.guardDraft(() => ({
		name: form.name(),
		startDate: form.start.date(),
		startTime: form.start.time(),
		endDate: form.end.date(),
		endTime: form.end.time(),
		description: form.description(),
		link: form.link(),
		showOnTv: form.showOnTv(),
		picture: picture.isChanged(),
	}));
	function approve(): Promise<boolean> {
		const from = form.start.composed();
		const to = form.end.composed();
		if (!from || !to) return Promise.resolve(false);
		const text = form.description().trim();
		const link = form.linkUrl();
		const pictureId = picture.pictureId();
		return props.actions
			.approveEvent({
				id: props.row()._id,
				name: form.name().trim(),
				startsAtLocal: from.local,
				endsAtLocal: to.local,
				...(text === "" ? {} : { description: text }),
				...(link === undefined ? {} : { link }),
				showOnTv: form.showOnTv(),
				...(pictureId ? { pictureId } : {}),
			})
			.then((decided) => {
				if (decided) picture.approved();
				return decided;
			});
	}
	return (
		<>
			<ReviewBody
				row={props.row()}
				badges={<EventSuggestionBadges event={props.payload()} />}
				slide={() => (
					<SlideSection
						srcdoc={form.slide}
						placeholder={form.placeholder}
						untilLine={form.untilLine}
					>
						<Switch
							label="Show on TV"
							checked={form.showOnTv()}
							onCheckedChange={(details) => {
								form.setShowOnTv(details.checked);
							}}
						/>
					</SlideSection>
				)}
			>
				<NewEventFields form={form} />
			</ReviewBody>
			<ReviewFooter
				row={props.row()}
				actions={props.actions}
				startDeciding={props.startDeciding}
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
							<RecordLink href={`/events?event=${eventId()}`}>
								Open the event
							</RecordLink>
						</PropertyRow>
					)}
				</Show>
			</ReviewBody>
			<ReviewFooter
				row={props.row()}
				actions={props.actions}
				startDeciding={props.startDeciding}
				primary={{
					label: "Mark done",
					run: () => props.actions.markDone({ id: props.row()._id }),
				}}
			/>
		</>
	);
}
