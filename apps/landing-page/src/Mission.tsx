import { For, useContext } from "solid-js";

import { metrics } from "./content.ts";
import { CountUp } from "./CountUp.tsx";
import { FIGURES_AT, FiguresShown, MissionPin } from "./MissionPin.tsx";
import { PhotoStory } from "./photoStory/PhotoStory.tsx";
import styles from "./Website.module.scss";

function Figures() {
	const areShown = useContext(FiguresShown);
	return (
		<dl
			class={`${styles.metrics} ${styles.pinFade}`}
			style={{ "--at": FIGURES_AT }}
		>
			<For each={metrics}>
				{(metric) => (
					<div>
						<dt>{metric.label}</dt>
						<dd>
							<CountUp {...metric} start={areShown} />
						</dd>
					</div>
				)}
			</For>
		</dl>
	);
}

export function Mission() {
	return (
		<section
			id="mission"
			class={`${styles.section} ${styles.missionSection}`}
			aria-labelledby="mission-title"
		>
			<MissionPin>
				<div class={styles.missionColumn}>
					<div class={styles.mission}>
						<h2
							id="mission-title"
							class={`${styles.missionLabel} ${styles.pinItem}`}
							style={{ "--at": 0.02 }}
						>
							Our Mission
						</h2>
						<div class={styles.statement}>
							<div
								class={styles.pinItem}
								style={{ "--at": 0.08 }}
							>
								<p data-entrance="reveal">
									<span class={styles.statementLead}>
										There is no playbook for innovation.
									</span>{" "}
									<span
										class={styles.pinFade}
										style={{ "--at": 0.2 }}
									>
										We believe in the power of ambitious
										people{" "}
										<br class={styles.desktopBreak} />{" "}
										building side by side.
									</span>
								</p>
							</div>
							<div
								class={styles.pinItem}
								style={{ "--at": 0.34 }}
							>
								<p data-entrance="reveal" data-order="1">
									From our base in the heart of Zurich, we
									research, <br class={styles.desktopBreak} />
									build, ship, and raise the bar for each
									other.
								</p>
							</div>
							<div
								class={styles.pinItem}
								style={{ "--at": 0.48 }}
							>
								<p data-entrance="reveal" data-order="2">
									<b>J floor</b> is the community of founders
									and <br class={styles.desktopBreak} />
									builders behind the next wave of great
									ventures.
								</p>
							</div>
						</div>
					</div>
					<Figures />
				</div>
			</MissionPin>
			<PhotoStory />
		</section>
	);
}
