/* oxlint-disable no-magic-numbers -- tuning tables: when each part of the pull back happens, in fractions of the zoom */
import { zurichPoint } from "./cities.ts";
import { europeWindow } from "./lattice.ts";
import { worldPoint } from "./projection.ts";

export type Size = { width: number; height: number };
export type Rect = { x: number; y: number; width: number; height: number };
/** Where Zurich is on the canvas and how many pixels one map unit is. */
export type Camera = { scale: number; zurichX: number; zurichY: number };
export type WorldView = {
	camera: Camera;
	/** How far the dots beyond the Europe map have appeared, 0 to 1. */
	reveal: number;
	/** How visible the connections from across Europe are, 0 to 1. */
	europeLinks: number;
	/** How visible the connections from across the world are, 0 to 1. */
	links: number;
};

/** The world, in map units, and how much of its box a fitted map fills. */
const worldTopLeft = worldPoint(-180, 84);
const worldBottomRight = worldPoint(180, -58);
const FIT_MARGIN = 0.94;

export function clamp01(value: number) {
	return Math.min(1, Math.max(0, value));
}
export function smooth(value: number) {
	const along = clamp01(value);
	return along * along * (3 - 2 * along);
}
function lerp(from: number, to: number, along: number) {
	return from + (to - from) * along;
}
/** 0 before `from`, 1 after `to`, eased in between. */
function span(along: number, from: number, to: number) {
	return smooth((along - from) / (to - from));
}

/** The camera that lays the Europe map's window exactly over `box` (on the canvas). */
export function boxCamera(box: Rect): Camera {
	const scale = box.height / europeWindow.height;
	return {
		scale,
		zurichX: box.x + zurichPoint.x * scale,
		zurichY: box.y + zurichPoint.y * scale,
	};
}

/** The whole world, as large as it fits in `fit`. */
export function fitCamera(fit: Rect): Camera {
	const width = worldBottomRight.x - worldTopLeft.x;
	const height = worldBottomRight.y - worldTopLeft.y;
	const scale = Math.min(fit.width / width, fit.height / height) * FIT_MARGIN;
	const centreX = (worldTopLeft.x + worldBottomRight.x) / 2;
	const centreY = (worldTopLeft.y + worldBottomRight.y) / 2;
	return {
		scale,
		zurichX: fit.x + fit.width / 2 + (zurichPoint.x - centreX) * scale,
		zurichY: fit.y + fit.height / 2 + (zurichPoint.y - centreY) * scale,
	};
}

function lerpCamera(from: Camera, to: Camera, along: number): Camera {
	return {
		scale: from.scale * (to.scale / from.scale) ** along,
		zurichX: lerp(from.zurichX, to.zurichX, along),
		zurichY: lerp(from.zurichY, to.zurichY, along),
	};
}

/** The map beyond Europe fills in over this part of the zoom. */
const REVEAL_FROM = 0.04;
const REVEAL_TO = 0.4;
/** The Europe connections let go while the map shrinks from half to a quarter of its card size. */
const EUROPE_GONE = 0.25;
const EUROPE_FULL = 0.5;
/** The world's connections start to arrive as the pull back settles. */
const LINKS_FROM = 0.6;
const LINKS_TO = 0.85;

/**
 * What the map looks like `along` (0 to 1) of the way through the pull back.
 * It begins on `start` (the card's own map) and ends with the whole world
 * fitted in `fit`: one map, one camera, nothing swapped on the way.
 */
export function viewAt(
	along: number,
	frames: { start: Camera; fit: Rect }
): WorldView {
	const { start, fit } = frames;
	const camera = lerpCamera(start, fitCamera(fit), span(along, 0, 1));
	return {
		camera,
		reveal: span(along, REVEAL_FROM, REVEAL_TO),
		europeLinks: span(camera.scale / start.scale, EUROPE_GONE, EUROPE_FULL),
		links: span(along, LINKS_FROM, LINKS_TO),
	};
}
