import { type HouseEvent } from "./content.ts";
import { Events } from "./Events.tsx";
import { Finale } from "./Finale.tsx";
import { Intro } from "./Intro.tsx";
import { Mission } from "./Mission.tsx";
import { site } from "./site.ts";
import styles from "./Website.module.scss";
export function Home(props: { now: number; events: HouseEvent[] }) {
	return (
		<>
			<Intro>
				<section
					id="home-content"
					data-intro-finale
					tabIndex={-1}
					class={styles.finale}
					aria-labelledby="opening-title"
				>
					<h1 id="opening-title" data-intro-tagline>
						Build in Zurich. Capture the world.
					</h1>
					<div class={styles.finaleActions}>
						<a
							class={styles.primary}
							data-intro-apply
							href={site.apply}
						>
							Apply
						</a>
						<a data-intro-events href="#events">
							Explore events
						</a>
					</div>
				</section>
			</Intro>
			<Mission />
			<Events now={props.now} events={props.events} />
			<Finale />
		</>
	);
}
