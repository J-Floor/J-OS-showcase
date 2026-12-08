import {
	EditableText,
	EmptyState,
	PropertyRow,
	Query,
} from "@j-os/design-system";
import { useMutation } from "convex-solidjs";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import type { Result } from "neverthrow";
import {
	type Accessor,
	type ComponentProps,
	For,
	type JSX,
	Show,
} from "solid-js";

import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import {
	DESCRIPTION_MAX,
	EVENT_LINK_MAX,
	NAME_MAX,
} from "../../../convex/lib/validate.ts";
import { type ClientError, ignoreFailure } from "../../lib/call.ts";
import { PersonListItem } from "../../shared/components/PersonListItem.tsx";
import { createEntityPatch } from "../../shared/entity/createEntityPatch.ts";
import { warmPeek } from "../../shared/entity/lazyPeek.tsx";
import { useOpenPeek } from "../../shared/entity/openEntity.ts";
import { SheetSection } from "../../shared/entity/SheetSection.tsx";
import { ICONS } from "../../shared/icons.ts";
import { InlineError } from "../../shared/InlineError.tsx";
import { LinkifiedText } from "../../shared/links/LinkifiedText.tsx";
import { SafeLink } from "../../shared/links/SafeLink.tsx";
import { personEntity } from "../community/entity.ts";

import { EventPicture } from "./EventPicture.tsx";
import styles from "./EventSheet.module.scss";
import { EventBoundaryRow } from "./EventTimeRange.tsx";
import { EventTvSection } from "./EventTvSection.tsx";
import { EventWebsiteSection } from "./EventWebsiteSection.tsx";
import { eventFields } from "./fields.ts";

/** One row of an event's attendee list. */
export type Attendee = FunctionReturnType<
	typeof api.events.listEventAttendees
>[number];

/** The fields one edit writes: any subset of what `updateEvent` takes. */
export type EventPatch = Omit<
	FunctionArgs<typeof api.events.updateEvent>,
	"eventId"
>;

/** Saves a change to the event. `key` is the event the edit began on (the
 *  control's `resetKey`); without it, the event on screen. */
export type PatchEvent = (
	patch: EventPatch,
	key?: Id<"events">
) => Promise<Result<unknown, ClientError>>;

/** One text row of an event: what it shows and how it saves. */
type TextField = {
	label: string;
	icon: NonNullable<ComponentProps<typeof PropertyRow>["icon"]>;
	maxLength: number;
	/** A required row refuses a blank, so it never commits `null`. */
	required?: true;
	multiline?: true;
	/** The value the row edits, read from the event. */
	value: (event: Doc<"events">) => string | undefined;
	/** The patch that saves an edited value; a clear is `null`. */
	patch: (value: string | null) => EventPatch;
	/** How the value reads while the sheet is not editing. */
	display: (event: Doc<"events">) => JSX.Element;
};

/** Spread into an `EditableText` that must not be blank. */
const REQUIRED = { required: true } satisfies { required: true };

/** The event's name, editable while the sheet is. A blank name is refused. */
const NAME_FIELD: TextField = {
	label: "Name",
	icon: ICONS.name,
	maxLength: NAME_MAX,
	required: true,
	value: (event) => event.name,
	patch: (value) => (value === null ? {} : { name: value }),
	display: (event) => <span>{event.name}</span>,
};

/** An event's description: the copy shown with it. */
const DESCRIPTION_FIELD: TextField = {
	label: eventFields.description.label,
	icon: eventFields.description.icon,
	maxLength: DESCRIPTION_MAX,
	multiline: true,
	value: (event) => event.description,
	patch: (value) => ({ description: value }),
	display: (event) => <LinkifiedText text={event.description} />,
};

/** Where people register (a Luma-style page); the TV slide's QR opens it. Board only: the row is absent for everyone else. */
const LINK_FIELD: TextField = {
	label: eventFields.link.label,
	icon: eventFields.link.icon,
	maxLength: EVENT_LINK_MAX,
	value: (event) => event.link,
	patch: (value) => ({ link: value }),
	display: (event) => (
		<Show when={event.link}>{(link) => <SafeLink url={link()} />}</Show>
	),
};

/** A text row of an event: it shows its value, and while the sheet is
 *  editing, edits it in place. The edit saves to the event it began on. */
function EventTextRow(props: {
	field: TextField;
	event: Accessor<Doc<"events">>;
	isEditing: Accessor<boolean>;
	onPatch: PatchEvent;
}) {
	return (
		<PropertyRow label={props.field.label} icon={props.field.icon}>
			<Show
				when={props.isEditing()}
				fallback={props.field.display(props.event())}
			>
				<EditableText
					label={props.field.label}
					multiline={props.field.multiline}
					{...(props.field.required ? REQUIRED : {})}
					resetKey={props.event()._id}
					value={props.field.value(props.event())}
					maxLength={props.field.maxLength}
					onCommit={(value, key) =>
						props.onPatch(props.field.patch(value), key)
					}
				/>
			</Show>
		</PropertyRow>
	);
}

/** The "Details" section: name and start/end, editable while `isEditing`.
 *  Each change saves at once and reports to the sheet's save status. */
export function EventDetailsItem(props: {
	event: Accessor<Doc<"events">>;
	isEditing: Accessor<boolean>;
	/** The sheet is open: a change failing once it closed toasts. */
	isOpen: Accessor<boolean>;
	/** Board only: the TV section is theirs to see and change. */
	canManage: boolean;
}) {
	const updateEvent = useMutation(api.events.updateEvent);
	function write(eventId: Id<"events">, change: EventPatch) {
		return updateEvent.mutateAsync({ eventId, ...change });
	}
	const entityPatch = createEntityPatch<EventPatch, Id<"events">>({
		key: () => props.event()._id,
		write,
		isOpen: () => props.isOpen(),
	});
	const { patch, error } = entityPatch;
	return (
		<>
			<SheetSection value="details" title="Details">
				<EventTextRow
					field={NAME_FIELD}
					event={props.event}
					isEditing={props.isEditing}
					onPatch={patch}
				/>
				<EventBoundaryRow
					boundary="start"
					event={props.event}
					isEditing={props.isEditing}
					onPatch={patch}
				/>
				<EventBoundaryRow
					boundary="end"
					event={props.event}
					isEditing={props.isEditing}
					onPatch={patch}
				/>
				<EventTextRow
					field={DESCRIPTION_FIELD}
					event={props.event}
					isEditing={props.isEditing}
					onPatch={patch}
				/>
				<Show when={props.canManage}>
					<EventTextRow
						field={LINK_FIELD}
						event={props.event}
						isEditing={props.isEditing}
						onPatch={patch}
					/>
				</Show>
				<EventPicture
					event={props.event}
					isEditing={props.isEditing}
					onPatch={(change, onAttempt) => {
						ignoreFailure(patch(change, undefined, onAttempt));
					}}
				/>
				<InlineError message={error()} />
			</SheetSection>
			<Show when={props.canManage}>
				<EventTvSection
					event={props.event}
					isEditing={props.isEditing}
					onPatch={patch}
				/>
				<EventWebsiteSection
					event={props.event}
					isEditing={props.isEditing}
					onPatch={patch}
				/>
			</Show>
		</>
	);
}

/** Who registered. Each attendee opens their person's peek over the event,
 *  morphing out of their row. */
function AttendeeList(props: { attendees: Accessor<Attendee[]> }) {
	const openPeek = useOpenPeek();
	return (
		<ul class={styles.attendees}>
			<For each={props.attendees()}>
				{(attendee) => (
					<li>
						<PersonListItem
							name={attendee.name}
							detail={attendee.email}
							open={() => {
								openPeek(personEntity, attendee.personId);
							}}
							warm={() => {
								warmPeek(personEntity);
							}}
							morphOf={attendee.personId}
						/>
					</li>
				)}
			</For>
		</ul>
	);
}

/** The board-only sections: who registered. */
export function EventAdminItems(props: {
	event: Accessor<Doc<"events">>;
	attendees: Accessor<Attendee[] | undefined>;
}) {
	return (
		<>
			<Query.Root data={props.attendees()}>
				<SheetSection
					value="attendees"
					title="Attendees"
					subtitle={<Query.Count />}
				>
					<Query.Empty>
						<EmptyState title="No one has registered yet" />
					</Query.Empty>
					<Query.Content of={props.attendees()}>
						{(rows) => <AttendeeList attendees={rows} />}
					</Query.Content>
				</SheetSection>
			</Query.Root>
		</>
	);
}
