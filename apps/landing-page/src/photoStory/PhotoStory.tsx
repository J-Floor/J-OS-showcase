import { createSignal, For, onCleanup, onMount, Show } from "solid-js";

import { Photo } from "../Photo.tsx";
import { chapterPhotos, storyScenes } from "../photos.ts";
import { trackProgress } from "../scroll/trackProgress.ts";
import { SpaceLayer } from "../space/Space.tsx";
import { spaceCopy } from "../space/spaceCopy.ts";
import { SpaceMap } from "../space/SpaceMap.tsx";
import { Backers } from "../world/Backers.tsx";
import { mapLabels } from "../world/cities.ts";
import { followFocus } from "../world/followFocus.ts";
import { createMapStage } from "../world/mapStage.ts";
import { fullTimeline, mapFirstTimeline } from "../world/timeline.ts";

import styles from "./PhotoStory.module.scss";
import { Scene, type StoryScene } from "./Scene.tsx";

/** The card that opens full screen is the space itself: the lounge with the J on the wall. */
const chapterPhoto = spaceCopy.photo;
const hero = storyScenes[0];
/** The four pictures around the card, as wide as their slots in PhotoStory.module.scss need. */
const SIDE_SIZES = "(width <= 42rem) max(43vw, 24vh), max(25vw, 44vh)";
/**
 * Scrolling pans the page sideways to a second mosaic: one big card ringed by
 * four pictures, which opens to full screen under centred text as the people
 * did. Decorative; the same stories are read from the mosaic.
 */
function Chapter(props: {
	photo: StoryScene["photo"];
	sides: StoryScene["photo"][];
	map: (parts: {
		canvas: HTMLCanvasElement;
		anchor: HTMLElement;
		labels: HTMLElement;
	}) => void;
}) {
	let canvas!: HTMLCanvasElement;
	let anchor!: HTMLDivElement;
	let labels!: HTMLDivElement;
	onMount(() => {
		props.map({ canvas, anchor, labels });
	});
	return (
		<section class={styles.chapter} aria-hidden="true">
			<For each={props.sides}>
				{(photo, position) => (
					<div
						class={styles.chapterTile}
						data-index={position() + 1}
						style={{ "--photo-position": photo.position }}
					>
						<Photo
							photo={photo}
							sizes={SIDE_SIZES}
							alt=""
							loading="eager"
							fetchpriority="low"
						/>
					</div>
				)}
			</For>
			<div
				class={styles.chapterWindow}
				data-index="0"
				style={{ "--photo-position": props.photo.position }}
			>
				<div class={styles.chapterFrame} data-map="true">
					<Photo
						photo={props.photo}
						sizes="max(100vw, 75vh)"
						alt=""
						loading="eager"
						fetchpriority="low"
					/>
					<div class={styles.chapterMap}>
						<SpaceMap
							anchor={(box) => {
								anchor = box;
							}}
						/>
					</div>
				</div>
				{/* The map is drawn here, at screen resolution and clipped with the card, over the box above. */}
				<canvas
					ref={canvas}
					class={styles.mapCanvas}
					aria-hidden="true"
				/>
				<div ref={labels} class={styles.mapLabels} aria-hidden="true">
					<For each={mapLabels}>
						{(city) => <span>{city.name}</span>}
					</For>
				</div>
			</div>
		</section>
	);
}

/**
 * Phone option B (review only, set by the picker on the site root): the pinned
 * stage plays photo to map, and the space words follow as a plain block after
 * the track. True only for that option on a phone.
 */
function createIsSpaceAfterTrack() {
	const [after, setAfter] = createSignal(false);
	onMount(() => {
		const found = document.querySelector("[data-site-root]");
		if (!found || typeof matchMedia !== "function") return;
		const root: Element = found;
		const phone = matchMedia("(width <= 42rem)");
		function read() {
			setAfter(root.getAttribute("data-space") === "b" && phone.matches);
		}
		read();
		const watcher = new MutationObserver(read);
		watcher.observe(root, {
			attributes: true,
			attributeFilter: ["data-space"],
		});
		phone.addEventListener("change", read);
		onCleanup(() => {
			watcher.disconnect();
			phone.removeEventListener("change", read);
		});
	});
	return after;
}

/**
 * The people fill the screen, then close into a window with four pictures
 * around it. Once they are all in place, scrolling pans on to a chapter whose
 * card opens full screen as the space itself, and the map of where its people
 * come from takes over that picture. The stage pins to the top of the screen
 * throughout, and the page scrolls on at the end.
 */
export function PhotoStory() {
	let track!: HTMLDivElement;
	let stop: (() => void) | undefined;
	let world: ReturnType<typeof createMapStage> | undefined;
	let latest = 0;
	const isSpaceAfterTrack = createIsSpaceAfterTrack();
	function timeline() {
		return isSpaceAfterTrack() ? mapFirstTimeline : fullTimeline;
	}
	function startMap(parts: {
		canvas: HTMLCanvasElement;
		anchor: HTMLElement;
		labels: HTMLElement;
	}) {
		world = createMapStage({
			track,
			...parts,
			timeline,
		});
		// The chapter mounts after the scroll is first read, so it starts from that reading.
		world.update(latest);
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(() => {
			world?.resize();
		});
		observer.observe(parts.canvas);
		onCleanup(() => {
			observer.disconnect();
		});
	}
	onMount(() => {
		stop = trackProgress(track, {
			onProgress: (progress) => {
				latest = progress;
				world?.update(progress);
			},
		});
	});
	onMount(() => {
		onCleanup(followFocus(track, timeline));
	});
	onCleanup(() => {
		stop?.();
		world?.dispose();
	});
	return (
		<>
			<div ref={track} class={styles.track}>
				<div class={styles.stage}>
					<div class={styles.world}>
						<For each={storyScenes}>
							{(scene, index) => (
								<Scene scene={scene} index={index()} />
							)}
						</For>
					</div>
					<Chapter
						photo={chapterPhoto}
						sides={chapterPhotos}
						map={startMap}
					/>
					<Show when={!isSpaceAfterTrack()}>
						<SpaceLayer />
					</Show>
					<Backers />
					<div class={styles.overture}>
						<span class={styles.overtureTitle}>
							{hero.headline}
						</span>
						<span class={styles.overtureLine}>{hero.line}</span>
					</div>
				</div>
			</div>
			<Show when={isSpaceAfterTrack()}>
				<SpaceLayer />
			</Show>
		</>
	);
}
