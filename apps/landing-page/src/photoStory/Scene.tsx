import type { storyScenes } from "../content.ts";

import styles from "./PhotoStory.module.scss";

export type StoryScene = (typeof storyScenes)[number];

/** One photo with its beat. The layouts differ only in how CSS places it. */
export function Scene(props: { scene: StoryScene; index: number }) {
	return (
		<figure
			class={styles.scene}
			data-index={props.index}
			style={{
				"--i": props.index,
				"--photo-position": props.scene.photo.position,
			}}
		>
			<div class={styles.frame}>
				<img
					src={props.scene.photo.src}
					alt={props.scene.photo.alt}
					width={props.scene.photo.width}
					height={props.scene.photo.height}
					loading="lazy"
					decoding="async"
				/>
			</div>
			<figcaption>
				<h3>{props.scene.headline}</h3>
				<span>{props.scene.line}</span>
			</figcaption>
		</figure>
	);
}
