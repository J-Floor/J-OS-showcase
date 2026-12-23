import { For, onCleanup, onMount, Show, type Component } from "solid-js";

import type { HouseEvent } from "../content.ts";
import { Card, GroupTitle, NoUpcoming } from "../EventCards.tsx";
import { revealOnScroll } from "../scroll/revealOnScroll.ts";

import { entriesOf, type Entry } from "./entries.ts";
import styles from "./EventCalendar.module.scss";

/** How many cards a row holds: the next few and the latest few. */
const PER_ROW = 4;

function Row(props: { entries: Entry[]; now: number; title: string }) {
	return (
		<Show when={props.entries.length > 0}>
			<GroupTitle>{props.title}</GroupTitle>
			<ul class={styles.dealRow}>
				<For each={props.entries}>
					{(entry, index) => (
						<Card
							event={entry.event}
							now={props.now}
							order={index()}
						/>
					)}
				</For>
			</ul>
		</Show>
	);
}

/**
 * The events calendar: each card drops in as it scrolls into view, one after
 * another within a row. The next events come first, then what just happened,
 * dimmed. Without motion it is a plain grid of cards.
 */
export function EventCalendar(props: {
	now: number;
	events: HouseEvent[];
	intro: Component;
}) {
	function entries() {
		return entriesOf(props.events, props.now);
	}
	function coming() {
		return entries()
			.filter((entry) => !entry.isPast)
			.slice(0, PER_ROW);
	}
	function past() {
		return entries()
			.filter((entry) => entry.isPast)
			.slice(0, PER_ROW);
	}
	let calendar!: HTMLDivElement;
	onMount(() => {
		for (const card of calendar.querySelectorAll<HTMLElement>("li"))
			onCleanup(revealOnScroll(card));
	});
	return (
		<div ref={calendar} class={styles.calendar}>
			<props.intro />
			<Show when={coming().length === 0}>
				<NoUpcoming />
			</Show>
			<Show when={entries().length > 0}>
				<Row entries={coming()} now={props.now} title="Upcoming" />
				<Row
					entries={past()}
					now={props.now}
					title="Recent highlights"
				/>
			</Show>
		</div>
	);
}
