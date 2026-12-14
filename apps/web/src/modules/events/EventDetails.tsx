import { EmptyState, Query } from "@j-os/design-system";
import { useMutation } from "convex-solidjs";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import type { Result } from "neverthrow";
import { type Accessor, For, Show } from "solid-js";

import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { type ClientError, ignoreFailure } from "../../lib/call.ts";
import { PersonListItem } from "../../shared/components/PersonListItem.tsx";
import { createEntityPatch } from "../../shared/entity/createEntityPatch.ts";
import { warmPeek } from "../../shared/entity/lazyPeek.tsx";
import { useOpenPeek } from "../../shared/entity/openEntity.ts";
import { SheetSection } from "../../shared/entity/SheetSection.tsx";
import { InlineError } from "../../shared/InlineError.tsx";
import { personEntity } from "../community/entity.ts";

import { EventPicture } from "./EventPicture.tsx";
import { EventRows } from "./EventRows.tsx";
import styles from "./EventSheet.module.scss";
import { EventTvSection } from "./EventTvSection.tsx";
import { EventWebsiteSection } from "./EventWebsiteSection.tsx";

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
				<EventRows
					event={props.event}
					isEditing={props.isEditing}
					onPatch={patch}
					canManage={props.canManage}
				/>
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
