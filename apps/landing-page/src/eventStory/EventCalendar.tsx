import { For, Show, type Component } from "solid-js";

import { eventGroups, type HouseEvent } from "../content.ts";
import { Card, GroupTitle, NoUpcoming } from "../EventCards.tsx";

import styles from "./EventCalendar.module.scss";

/** How many cards a row holds on a wide screen; the highlights fill one row. */
const PER_ROW = 4;

function Row(props: { events: HouseEvent[]; now: number; title: string }) {
	return (
		<Show when={props.events.length > 0}>
			<GroupTitle>{props.title}</GroupTitle>
			<ul class={styles.dealRow}>
				<For each={props.events}>
					{(event, index) => (
						<Card
							event={event}
							now={props.now}
							order={index() % PER_ROW}
						/>
					)}
				</For>
			</ul>
		</Show>
	);
}

/**
 * The events calendar: each card drops in as it scrolls into view, one after
 * another within a row. Every coming event is listed, then what just happened,
 * dimmed. Without motion it is a plain grid of cards.
 */
export function EventCalendar(props: {
	now: number;
	events: HouseEvent[];
	intro: Component;
}) {
	function groups() {
		return eventGroups(props.events, props.now);
	}
	return (
		<div class={styles.calendar}>
			<props.intro />
			<Show when={groups().upcoming.length === 0}>
				<NoUpcoming />
			</Show>
			<Row events={groups().upcoming} now={props.now} title="Upcoming" />
			<Row
				events={groups().recent.slice(0, PER_ROW)}
				now={props.now}
				title="Recent highlights"
			/>
		</div>
	);
}
