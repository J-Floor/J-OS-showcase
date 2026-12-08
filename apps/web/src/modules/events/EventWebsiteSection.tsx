import { Checkbox, PropertyRow } from "@j-os/design-system";
import { Show, type Accessor, type JSX } from "solid-js";

import type { Doc } from "../../../convex/_generated/dataModel";
import { ignoreFailure } from "../../lib/call.ts";
import { SheetSection } from "../../shared/entity/SheetSection.tsx";

import type { PatchEvent } from "./EventDetails.tsx";
import { eventFields } from "./fields.ts";

/** The "Website" section: whether the event is listed on the public website. */
export function EventWebsiteSection(props: {
	event: Accessor<Doc<"events">>;
	isEditing: Accessor<boolean>;
	onPatch: PatchEvent;
}): JSX.Element {
	return (
		<SheetSection value="website" title="Website">
			<PropertyRow
				label={eventFields.showOnWebsite.label}
				icon={eventFields.showOnWebsite.icon}
			>
				<Show
					when={props.isEditing()}
					fallback={
						<span>
							{props.event().showOnWebsite ? "Yes" : "No"}
						</span>
					}
				>
					<Checkbox
						checked={props.event().showOnWebsite ?? false}
						onCheckedChange={(details) => {
							ignoreFailure(
								props.onPatch(
									{ showOnWebsite: details.checked === true },
									props.event()._id
								)
							);
						}}
					>
						{eventFields.showOnWebsite.label}
					</Checkbox>
				</Show>
			</PropertyRow>
		</SheetSection>
	);
}
