import type { Doc } from "../../../../convex/_generated/dataModel";
import type { PageCardRecord } from "../../../../convex/cli/heldCard.ts";
import {
	cliModeOf,
	type CliCards,
	valuesOf,
} from "../../../shared/entity/cardEntry.ts";
import type { CardMode } from "../../../shared/entity/cardMode.tsx";
import { EventPicture } from "../EventPicture.tsx";
import { EventRows, type EventField } from "../EventRows.tsx";
import { EventTvRows } from "../EventTvSection.tsx";
import { EventWebsiteRows } from "../EventWebsiteSection.tsx";

/** A held call's card: the event's rows, the same tree the sheet shows, read-only for the fields
 *  the call holds. A held call comes from a board member, so the link row shows. */
function EventCliCard(props: { record: PageCardRecord }) {
	function mode(): CardMode<EventField> {
		return cliModeOf<EventField>(props.record);
	}
	function event() {
		return valuesOf<Doc<"events">>(props.record);
	}
	return (
		<>
			<EventRows event={event} mode={mode()} canManage />
			<EventPicture event={event} mode={mode()} />
			<EventTvRows event={event} mode={mode()} />
			<EventWebsiteRows event={event} mode={mode()} />
		</>
	);
}

export const EVENT_CLI_CARDS: CliCards = {
	"events.create": EventCliCard,
	"events.update": EventCliCard,
	"events.delete": EventCliCard,
	"suggestions.approve-event": EventCliCard,
};
