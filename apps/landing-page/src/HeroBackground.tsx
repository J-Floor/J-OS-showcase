import styles from "./HeroBackground.module.scss";
import { LoopingVideo } from "./LoopingVideo.tsx";
import background from "./videos/background.mp4?video";

const POSTER = "/assets/hero/poster.webp";

export function HeroBackground() {
	return (
		<div class={styles.background} data-hero-background aria-hidden="true">
			{/* oxlint-disable-next-line jos/responsive-media -- the poster is one 38 KB file, and the video shows the same one */}
			<img
				src={POSTER}
				alt=""
				width="1440"
				height="810"
				fetchpriority="high"
			/>
			<LoopingVideo files={background} poster={POSTER} />
			<div class={styles.overlay} />
		</div>
	);
}
