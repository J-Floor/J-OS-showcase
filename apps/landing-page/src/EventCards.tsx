import { onCleanup, onMount, Show, type JSX } from "solid-js";

import {
	eventDay,
	eventMonth,
	eventState,
	eventTime,
	type HouseEvent,
} from "./content.ts";
import styles from "./EventCards.module.scss";
import { revealOnScroll } from "./scroll/revealOnScroll.ts";

type CardProps = { event: HouseEvent; now: number };

function Register(props: CardProps) {
	return (
		<Show
			when={
				eventState(props.event, props.now) !== "Past event" &&
				props.event.registration
			}
		>
			{(url) => (
				<a class={styles.register} href={url()}>
					Register ↗
				</a>
			)}
		</Show>
	);
}

/** An event's card: its date, title, words, time and where to register; `order` is its place in the calendar's entrance. */
export function Card(props: CardProps & { order: number }) {
	let card!: HTMLLIElement;
	onMount(() => {
		onCleanup(revealOnScroll(card));
	});
	return (
		<li
			ref={card}
			class={styles.card}
			style={{ "--order": props.order }}
			data-past={eventState(props.event, props.now) === "Past event"}
		>
			<time dateTime={props.event.start} class={styles.chip}>
				<b>{eventDay(props.event.start)}</b>
				<span>{eventMonth(props.event.start)}</span>
			</time>
			<h4>{props.event.title}</h4>
			<div
				class={styles.location}
				data-default={props.event.location === undefined}
			>
				{props.event.location === undefined
					? "At J floor"
					: `At ${props.event.location}`}
			</div>
			<Show when={props.event.description}>
				<p>{props.event.description}</p>
			</Show>
			<div class={styles.cardFoot}>
				<span>{eventTime(props.event.start)}</span>
				<Register event={props.event} now={props.now} />
			</div>
		</li>
	);
}

export function NoUpcoming() {
	return (
		<p class={styles.empty}>
			No upcoming events. Explore recent highlights or{" "}
			<a href="/contact">get in touch</a>.
		</p>
	);
}

export function GroupTitle(props: { children: JSX.Element }) {
	return <h3 class={styles.groupTitle}>{props.children}</h3>;
}
