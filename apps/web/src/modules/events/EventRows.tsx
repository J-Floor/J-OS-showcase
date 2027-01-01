import { EditableText, PropertyRow } from "@j-os/design-system";
import { type Accessor, type ComponentProps, type JSX, Show } from "solid-js";

import type { Doc, Id } from "../../../convex/_generated/dataModel";
import {
	DESCRIPTION_MAX,
	EVENT_LINK_MAX,
	NAME_MAX,
} from "../../../convex/lib/validate.ts";
import { ignoreFailure } from "../../lib/call.ts";
import {
	type CardMode,
	isShown,
	ModeValue,
	modeOf,
} from "../../shared/entity/cardMode.tsx";
import { ICONS } from "../../shared/icons.ts";
import { LinkifiedText } from "../../shared/links/LinkifiedText.tsx";
import { SafeLink } from "../../shared/links/SafeLink.tsx";
import type { SyncedField } from "../../shared/syncedField.ts";

import type { EventPatch, PatchEvent } from "./EventDetails.tsx";
import styles from "./EventSheet.module.scss";
import { EventBoundaryRow } from "./EventTimeRange.tsx";
import { eventFields } from "./fields.ts";

/** The event fields a card can show, by the record's schema names. */
export type EventField =
	| "name"
	| "startsAtLocal"
	| "endsAtLocal"
	| "location"
	| "description"
	| "link"
	| "pictureId"
	| "showOnTv"
	| "showOnWebsite"
	| "tvUntilLocal";

/** The readable event values both a saved event and a held record satisfy. `tvUntilLocal` is
 *  the write's own key (the event stores `tvUntil`), so only a held record carries it. */
export type EventValues = Partial<Doc<"events">> & {
	tvUntilLocal?: string | null | undefined;
};

/** Saves a text row's edit: a patch with the key of the event the edit began on. */
export function saveWith(
	onPatch: PatchEvent | undefined,
	patch: EventPatch,
	key?: Id<"events">
): void {
	if (onPatch === undefined) return;
	ignoreFailure(key === undefined ? onPatch(patch) : onPatch(patch, key));
}

/** A text row's definition: what it shows and how it saves. */
type TextField = {
	name: "name" | "location" | "description" | "link";
	label: string;
	icon: NonNullable<ComponentProps<typeof PropertyRow>["icon"]>;
	maxLength: number;
	placeholder?: string;
	/** A required row refuses a blank, so it never commits `null`. */
	required?: true;
	multiline?: true;
	/** The value the row edits, read from the event. */
	value: (event: EventValues) => string | null | undefined;
	/** The patch that saves an edited value; a clear is `null`. */
	patch: (value: string | null) => EventPatch;
	/** How the value reads while the sheet is not editing, and in read and cli modes. */
	display: (value: string | null) => JSX.Element;
};

/** Spread into an `EditableText` that must not be blank. */
const REQUIRED = { required: true } satisfies { required: true };

/** The event's name, editable while the sheet is. A blank name is refused. */
const NAME_FIELD: TextField = {
	name: "name",
	label: "Name",
	icon: ICONS.name,
	maxLength: NAME_MAX,
	required: true,
	value: (event) => event.name,
	patch: (value) => (value === null ? {} : { name: value }),
	display: (value) => <span>{value}</span>,
};

/** An event's optional off-site venue; unset means J floor. */
const LOCATION_FIELD: TextField = {
	name: "location",
	label: eventFields.location.label,
	icon: eventFields.location.icon,
	maxLength: NAME_MAX,
	placeholder: "J floor (default)",
	value: (event) => event.location,
	patch: (value) => ({ location: value }),
	display: (value) => (
		<Show
			when={value}
			fallback={<span class={styles.defaultLocation}>J floor</span>}
		>
			{(venue) => <span>{venue()}</span>}
		</Show>
	),
};

/** An event's description: the copy shown with it. */
const DESCRIPTION_FIELD: TextField = {
	name: "description",
	label: eventFields.description.label,
	icon: eventFields.description.icon,
	maxLength: DESCRIPTION_MAX,
	multiline: true,
	value: (event) => event.description,
	patch: (value) => ({ description: value }),
	display: (value) => <LinkifiedText text={value ?? undefined} />,
};

/** Where people register (a Luma-style page); the TV slide's QR opens it. */
const LINK_FIELD: TextField = {
	name: "link",
	label: eventFields.link.label,
	icon: eventFields.link.icon,
	maxLength: EVENT_LINK_MAX,
	value: (event) => event.link,
	patch: (value) => ({ link: value }),
	display: (value) => (
		<Show when={value}>{(link) => <SafeLink url={link()} />}</Show>
	),
};

/** A yes or no value's text, as the sheet shows it while not editing. */
export function yesOrNo(value: boolean | null | undefined): string {
	return value ? "Yes" : "No";
}

/** One text row. Edit mode: shows its value, and while `isEditing`, edits it in place. Read and
 *  cli modes: the sheet's read-only display of the held value, old → new for a held change. */
function EventTextRow(props: {
	field: TextField;
	event: Accessor<EventValues>;
	mode: CardMode<EventField>;
	isEditing?: Accessor<boolean> | undefined;
	onPatch?: PatchEvent | undefined;
}) {
	function isEditing() {
		return props.isEditing?.() ?? false;
	}
	// Live: the control reads the event as it is now. Its save goes through `onPatch` below.
	const field: SyncedField<string | null, Id<"events">> = {
		value: () => props.field.value(props.event()) ?? null,
		commit: (value, key) => props.onPatch?.(props.field.patch(value), key),
	};
	return (
		<Show when={isShown(props.mode, props.field.name)}>
			<PropertyRow label={props.field.label} icon={props.field.icon}>
				<Show
					when={props.mode.kind !== "edit" || isEditing()}
					fallback={props.field.display(field.value())}
				>
					<ModeValue
						mode={props.mode}
						name={props.field.name}
						field={field}
					>
						{(value, isLocked) => (
							<Show
								when={!isLocked}
								fallback={props.field.display(value.value())}
							>
								<EditableText
									label={props.field.label}
									multiline={props.field.multiline}
									placeholder={props.field.placeholder}
									{...(props.field.required ? REQUIRED : {})}
									resetKey={props.event()._id}
									value={value.value()}
									maxLength={props.field.maxLength}
									onCommit={(text, key) =>
										value.commit(text, key)
									}
								/>
							</Show>
						)}
					</ModeValue>
				</Show>
			</PropertyRow>
		</Show>
	);
}

/** The event's detail rows, in order: name, start and end, description, and the link (`canManage`
 *  only on the sheet). The sheet and a card render this same tree. */
export function EventRows(props: {
	event: Accessor<EventValues>;
	mode?: CardMode<EventField> | undefined;
	isEditing?: Accessor<boolean> | undefined;
	onPatch?: PatchEvent | undefined;
	canManage: boolean;
}): JSX.Element {
	return (
		<>
			<EventTextRow
				field={NAME_FIELD}
				event={props.event}
				mode={modeOf(props.mode)}
				isEditing={props.isEditing}
				onPatch={props.onPatch}
			/>
			<EventBoundaryRow
				boundary="start"
				event={props.event}
				mode={modeOf(props.mode)}
				isEditing={props.isEditing}
				onPatch={props.onPatch}
			/>
			<EventBoundaryRow
				boundary="end"
				event={props.event}
				mode={modeOf(props.mode)}
				isEditing={props.isEditing}
				onPatch={props.onPatch}
			/>
			<EventTextRow
				field={LOCATION_FIELD}
				event={props.event}
				mode={modeOf(props.mode)}
				isEditing={props.isEditing}
				onPatch={props.onPatch}
			/>
			<EventTextRow
				field={DESCRIPTION_FIELD}
				event={props.event}
				mode={modeOf(props.mode)}
				isEditing={props.isEditing}
				onPatch={props.onPatch}
			/>
			<Show when={props.canManage}>
				<EventTextRow
					field={LINK_FIELD}
					event={props.event}
					mode={modeOf(props.mode)}
					isEditing={props.isEditing}
					onPatch={props.onPatch}
				/>
			</Show>
		</>
	);
}
