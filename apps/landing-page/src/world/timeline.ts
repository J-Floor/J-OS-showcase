/**
 * The pinned stage is one long scroll, in screens: the people story, then the
 * space, then the world. The CSS (`--sp`, `--ss`, `--sw` in PhotoStory) uses
 * the same lengths, written out as fractions of the whole.
 */
export const STAGE_SCREENS = 14.1;
const STORY_SCREENS = 6;
const SPACE_START_SCREENS = 3.6;
const SPACE_SCREENS = 5;
const WORLD_START_SCREENS = 8.1;
const WORLD_SCREENS = 6;

/** How long the whole stage is and where the world starts, both in screens. */
export type Timeline = { screens: number; worldStart: number };

export const fullTimeline: Timeline = {
	screens: STAGE_SCREENS,
	worldStart: WORLD_START_SCREENS,
};

/**
 * Phone option B (review only): the words follow the track, so the world
 * starts as soon as the map has taken over the photo, with no hold for them.
 * Its track is 11.3 screens (PhotoStory.module.scss).
 */
export const mapFirstTimeline: Timeline = { screens: 11.3, worldStart: 5.3 };

function part(
	progress: number,
	screens: number,
	start: number,
	length: number
) {
	return Math.min(1, Math.max(0, (progress * screens - start) / length));
}

/** The progress of the stage (0 to 1) at which the world scroll is `world` of the way through. */
export function progressAtWorld(world: number, timeline = fullTimeline) {
	return (timeline.worldStart + world * WORLD_SCREENS) / timeline.screens;
}

/** How far along each part of the stage is, 0 to 1. */
export function phasesOf(progress: number, timeline = fullTimeline) {
	const { screens, worldStart } = timeline;
	return {
		story: part(progress, screens, 0, STORY_SCREENS),
		space: part(progress, screens, SPACE_START_SCREENS, SPACE_SCREENS),
		world: part(progress, screens, worldStart, WORLD_SCREENS),
	};
}
