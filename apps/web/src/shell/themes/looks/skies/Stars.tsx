import styles from "./skies.module.scss";

/** Seventy stars, placed by a fixed rule so they are the same every night. */
const STAR_COUNT = 70;
const STAR_SPREAD = 61.8;
const STAR_ROW = 37.7;
const STAR_SIZE_STEP = 0.35;
const STAR_SIZE_BASE = 0.6;
const STAR_SIZE_CYCLE = 4;
const STAR_SHINE_STEP = 0.14;
const STAR_SHINE_BASE = 0.3;
const STAR_SHINE_CYCLE = 5;
const PERCENT = 100;

export function Stars() {
	return (
		<svg class={styles.stars} aria-hidden="true">
			{Array.from({ length: STAR_COUNT }, (_, index) => (
				<circle
					cx={`${(index * STAR_SPREAD) % PERCENT}%`}
					cy={`${(index * STAR_ROW) % PERCENT}%`}
					r={
						STAR_SIZE_BASE +
						(index % STAR_SIZE_CYCLE) * STAR_SIZE_STEP
					}
					fill="light-dark(#3f4b94,#fff)"
					opacity={
						STAR_SHINE_BASE +
						(index % STAR_SHINE_CYCLE) * STAR_SHINE_STEP
					}
				/>
			))}
		</svg>
	);
}
