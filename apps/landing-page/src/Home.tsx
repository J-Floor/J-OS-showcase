import type { HouseEvent } from "./content.ts";
import { Events } from "./Events.tsx";
import { Intro } from "./Intro.tsx";
import { Mission } from "./Mission.tsx";
import { Partners } from "./Partners.tsx";
import { site } from "./site.ts";
import styles from "./Website.module.scss";
function Vision() {
	return (
		<section class={styles.section} aria-labelledby="zurich-title">
			<div data-entrance="heading" class={styles.sectionIntro}>
				<p class={styles.label}>Built for Zurich</p>
				<h2 id="zurich-title">
					Rooted here.
					<br />
					Looking ahead.
				</h2>
			</div>
			<ol class={styles.timeline} role="list">
				<li>
					<p class={styles.label}>
						<time dateTime="2026-04">April 2026</time>
					</p>
					<h3>J floor opens.</h3>
					<p>
						Started from a small community of builders from ETH
						Zurich, J floor officially launches in Zurich.
					</p>
				</li>
				<li>
					<p class={styles.label}>Since then</p>
					<h3>Growing together.</h3>
					<p>
						Founders building side by side, sharing knowledge and
						connections, and turning early projects into funded
						companies.
					</p>
				</li>
				<li>
					<p class={styles.label}>Looking ahead</p>
					<h3>An enduring home.</h3>
					<p>
						Bringing Zurich’s builders, researchers, and founders
						together. A lasting home for shared ambition and ideas
						moving forward.
					</p>
				</li>
			</ol>
			<Partners />
		</section>
	);
}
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
							Apply for membership{" "}
							<span aria-hidden="true">↗</span>
						</a>
						<a data-intro-events href="#events">
							Explore events <span aria-hidden="true">↓</span>
						</a>
					</div>
				</section>
			</Intro>
			<Mission />
			<Events now={props.now} events={props.events} />
			<Vision />
			<section
				class={styles.invitation}
				aria-labelledby="invitation-title"
			>
				<p class={styles.label}>Your next chapter</p>
				<h2 id="invitation-title">
					Bring what you’re building.
					<br />
					And who you are.
				</h2>
				<p>
					Exploring an idea, finding your footing, or building again?
					There’s room for different stages and perspectives. Come
					ready to participate and contribute.
				</p>
				<div class={styles.actions}>
					<a class={styles.primary} href={site.apply}>
						Apply for membership <span aria-hidden="true">↗</span>
					</a>
					<span>No equity. No fees.</span>
				</div>
			</section>
		</>
	);
}
