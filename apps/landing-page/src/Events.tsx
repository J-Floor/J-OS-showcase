import type { HouseEvent } from "./content.ts";
import { EventCalendar } from "./eventStory/EventCalendar.tsx";
import styles from "./Website.module.scss";

function EventsIntro() {
	return (
		<div class={styles.sectionIntro} data-entrance="heading">
			<h2 id="events-title">Upcoming events.</h2>
			<p>
				We open our doors regularly to gather the community around good
				conversations and new ideas.
			</p>
		</div>
	);
}

export function Events(props: { now: number; events: HouseEvent[] }) {
	return (
		<section
			id="events"
			class={styles.section}
			aria-labelledby="events-title"
		>
			<EventCalendar
				now={props.now}
				events={props.events}
				intro={EventsIntro}
			/>
		</section>
	);
}
