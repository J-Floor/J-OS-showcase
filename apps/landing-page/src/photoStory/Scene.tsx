import { Photo } from "../Photo.tsx";
import type { storyScenes } from "../photos.ts";

import styles from "./PhotoStory.module.scss";

export type StoryScene = (typeof storyScenes)[number];

/**
 * The opening photo covers the whole screen, so a tall screen draws it wider
 * than itself. A phone asks for about half of that: its screen has three
 * pixels per CSS pixel, and the full width would make it load the 4K file.
 */
const OPENING_SIZES = "(width <= 42rem) 65vh, max(100vw, 139vh)";
/** The others are drawn at their slot's scale, except in the plain list, where they are full width. */
const TILE_SIZES =
	"(prefers-reduced-motion: reduce) 100vw, (width <= 42rem) 45vh, max(33vw, 50vh)";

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
				<Photo
					photo={props.scene.photo}
					sizes={props.index === 0 ? OPENING_SIZES : TILE_SIZES}
					alt={props.scene.photo.alt}
				/>
			</div>
			<figcaption>
				<h3>{props.scene.headline}</h3>
				<span>{props.scene.line}</span>
			</figcaption>
		</figure>
	);
}
