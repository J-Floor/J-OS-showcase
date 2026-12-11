import { For } from "solid-js";

import { metrics, photoSlots } from "./content.ts";
import { CountUp } from "./CountUp.tsx";
import styles from "./Website.module.scss";

function Photo(props: { index: number }) {
	function photo() {
		return photoSlots[props.index];
	}
	return (
		<figure
			class={styles.photo}
			data-kind={photo().ratio}
			data-entrance="image"
		>
			<div class={styles.photoField}>
				<img
					src={photo().src}
					alt={photo().alt}
					width={photo().width}
					height={photo().height}
					loading="lazy"
					decoding="async"
					style={{ "--photo-position": photo().position }}
				/>
			</div>
			<figcaption>{photo().title}</figcaption>
		</figure>
	);
}
export function Mission() {
	return (
		<section
			id="mission"
			class={`${styles.section} ${styles.missionSection}`}
			aria-labelledby="mission-title"
		>
			<div class={styles.missionColumn}>
				<div class={styles.mission}>
					<h2 id="mission-title" class={styles.missionLabel}>
						Our Mission
					</h2>
					<div class={styles.statement}>
						<p data-entrance="reveal">
							<span class={styles.statementLead}>
								We believe there is no playbook for innovation.
							</span>{" "}
							<br />
							<br />
							We believe in the power of ambitious people <br />{" "}
							building side by side.
						</p>
						<p data-entrance="reveal" data-order="1">
							J floor is the community of founders and builders
							behind Switzerland’s next wave of great ventures.
						</p>
						<p data-entrance="reveal" data-order="2">
							From our base in the heart of Zurich, founders and
							builders explore, research, build, ship, and raise
							the bar for each other.
						</p>
					</div>
				</div>
				<dl class={styles.metrics}>
					<For each={metrics}>
						{(metric) => (
							<div>
								<dt>{metric.label}</dt>
								<dd>
									<CountUp {...metric} />
								</dd>
							</div>
						)}
					</For>
				</dl>
			</div>
			<div class={styles.photoGallery}>
				<Photo index={0} />
				<div class={styles.photoPair}>
					<Photo index={1} />
					<Photo index={2} />
				</div>
			</div>
		</section>
	);
}
