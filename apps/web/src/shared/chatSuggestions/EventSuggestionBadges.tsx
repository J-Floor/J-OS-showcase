import { Badge } from "@j-os/design-system";
import { Show } from "solid-js";

import type { EventPayload } from "./summary.ts";

const OFF_SITE_SCORE_THRESHOLD = 0.5;

const EVENT_KIND_LABELS = {
	new: undefined,
	change: "Change to an event",
	cancel: "Cancellation",
} as const;

/** What the board should know about an event suggestion before acting on
 *  it: whether it changes or cancels an event, where it came from (Luma), and
 *  what the bot was unsure of. */
export function EventSuggestionBadges(props: { event: EventPayload }) {
	return (
		<>
			<Show when={EVENT_KIND_LABELS[props.event.eventKind]}>
				{(label) => <Badge status="info">{label()}</Badge>}
			</Show>
			<Show when={props.event.foundOn}>
				{(site) => <Badge status="info">{`From ${site()}`}</Badge>}
			</Show>
			<Show when={props.event.placeUnknown}>
				<Badge status="warning">Check place</Badge>
			</Show>
			<Show when={props.event.atJfloorScore < OFF_SITE_SCORE_THRESHOLD}>
				<Badge status="warning">
					{props.event.place
						? `Off-site: ${props.event.place}`
						: "Not at J floor"}
				</Badge>
			</Show>
			<Show when={!props.event.dateAgreed}>
				<Badge status="warning">Check date</Badge>
			</Show>
			<Show when={props.event.timeGuessed}>
				<Badge status="warning">Check time</Badge>
			</Show>
		</>
	);
}
