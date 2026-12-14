import { Checkbox, PropertyRow } from "@j-os/design-system";
import { Show, type Accessor, type JSX } from "solid-js";

import type { Doc } from "../../../convex/_generated/dataModel";
import {
	type CardMode,
	isShown,
	ModeValue,
	modeOf,
} from "../../shared/entity/cardMode.tsx";
import { SheetSection } from "../../shared/entity/SheetSection.tsx";
import type { SyncedField } from "../../shared/syncedField.ts";

import type { PatchEvent } from "./EventDetails.tsx";
import type { EventField, EventValues } from "./EventRows.tsx";
import { saveWith, yesOrNo } from "./EventRows.tsx";
import { eventFields } from "./fields.ts";

/** The website row: whether the event is listed on the public website. On the sheet it is a
 *  checkbox while editing; otherwise, and on a card, Yes or No as text. */
export function EventWebsiteRows(props: {
	event: Accessor<EventValues>;
	mode?: CardMode<EventField> | undefined;
	isEditing?: Accessor<boolean> | undefined;
	onPatch?: PatchEvent | undefined;
}): JSX.Element {
	function isEditing(): boolean {
		return props.isEditing?.() ?? false;
	}
	// Live: the checkbox reads the event as it is now. Its save goes through `saveWith` below, not here.
	const field: SyncedField<boolean> = {
		value: () => props.event().showOnWebsite ?? false,
		commit: () => {},
	};
	return (
		<Show when={isShown(modeOf(props.mode), "showOnWebsite")}>
			<PropertyRow
				label={eventFields.showOnWebsite.label}
				icon={eventFields.showOnWebsite.icon}
			>
				<Show
					when={modeOf(props.mode).kind !== "edit" || isEditing()}
					fallback={<span>{yesOrNo(field.value())}</span>}
				>
					<ModeValue
						mode={modeOf(props.mode)}
						name="showOnWebsite"
						field={field}
					>
						{(value, isLocked) => (
							<Show
								when={!isLocked}
								fallback={<span>{yesOrNo(value.value())}</span>}
							>
								<Checkbox
									checked={value.value()}
									onCheckedChange={(details) => {
										saveWith(
											props.onPatch,
											{
												showOnWebsite:
													details.checked === true,
											},
											props.event()._id
										);
									}}
								>
									{eventFields.showOnWebsite.label}
								</Checkbox>
							</Show>
						)}
					</ModeValue>
				</Show>
			</PropertyRow>
		</Show>
	);
}

/** The "Website" section: whether the event is listed on the public website. */
export function EventWebsiteSection(props: {
	event: Accessor<Doc<"events">>;
	isEditing: Accessor<boolean>;
	onPatch: PatchEvent;
}): JSX.Element {
	return (
		<SheetSection value="website" title="Website">
			<EventWebsiteRows
				event={props.event}
				isEditing={props.isEditing}
				onPatch={props.onPatch}
			/>
		</SheetSection>
	);
}
