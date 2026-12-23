import {
	boxCamera,
	clamp01,
	viewAt,
	type Rect,
	type Size,
	type WorldView,
} from "./camera.ts";
import { mapLabels, zurichCity, zurichPoint } from "./cities.ts";
import { europeDotPresence, mapFrame } from "./mapFrame.ts";
import { createMapRenderer, type MapRenderer } from "./mapRenderer.ts";
import { worldPoint } from "./projection.ts";
import { phasesOf, type Timeline } from "./timeline.ts";

/** How much of the world scroll is spent pulling back; the tiers then take the rest. */
const ZOOM_LENGTH = 0.47;
/** The tiers start to arrive just before the pull back has finished. */
const TIERS_OVERLAP = 0.05;
/** The tiers are all in by here, so the last of the scroll is a short hold on the finished world. */
const TIERS_END = 0.97;

/** Past this share of the tiers, the event partners have taken over from the sponsors (phone crossfade, Backers.module.scss). */
const TIERS_HANDOFF = 0.575;

/** Which tier is up at `tiers` (0 to 1) of the way through: the one a phone shows when the two share a space. */
export function tierUp(tiers: number) {
	return tiers < TIERS_HANDOFF ? "sponsors" : "event-partners";
}

/** How far through the tiers the world scroll is, 0 to 1. */
export function tiersOf(world: number) {
	const begin = ZOOM_LENGTH - TIERS_OVERLAP;
	return clamp01((world - begin) / (TIERS_END - begin));
}

/** How far through the world scroll the tiers are `tiers` of the way in: `tiersOf` the other way round. */
export function worldOfTiers(tiers: number) {
	const begin = ZOOM_LENGTH - TIERS_OVERLAP;
	return begin + tiers * (TIERS_END - begin);
}

type ScreenBox = Pick<DOMRect, "left" | "top" | "width" | "height">;

/** Where `inner` sits inside `outer` in the canvas's own pixels, even while the card around both is scaled. */
export function within(inner: ScreenBox, outer: ScreenBox, own: Size): Rect {
	const unit = own.width > 0 ? outer.width / own.width : 1;
	return {
		x: (inner.left - outer.left) / unit,
		y: (inner.top - outer.top) / unit,
		width: inner.width / unit,
		height: inner.height / unit,
	};
}

const labelPoints = mapLabels.map((city) => worldPoint(city.lon, city.lat));

/**
 * Puts each city's name next to its place on the map. A name shows exactly
 * when its dot does (and with the Europe map); Zurich's, always while the
 * Europe map is up.
 */
function placeLabels(box: HTMLElement, view: WorldView, time: number) {
	const { camera, europeLinks } = view;
	labelPoints.forEach((point, index) => {
		const label = box.children[index];
		if (!(label instanceof HTMLElement)) return;
		const { name } = mapLabels[index];
		const presence =
			name === zurichCity.name ? 1 : europeDotPresence(name, time);
		label.style.setProperty("--show", String(presence * europeLinks));
		label.style.setProperty(
			"--x",
			`${camera.zurichX + (point.x - zurichPoint.x) * camera.scale}px`
		);
		label.style.setProperty(
			"--y",
			`${camera.zurichY + (point.y - zurichPoint.y) * camera.scale}px`
		);
	});
}

/**
 * Drives the map of the pinned stage. One GPU canvas covers the card's
 * window: it lays the Europe map over `anchor` (the card's map box, wherever
 * the card's own motion has put it), then pulls the camera back from there to
 * the whole world, fitted into the Backers section's map slot (`data-map-slot`
 * in `track`, the space its layout leaves between the title and the tiers).
 * Both boxes are measured every frame, so a resize or a turned phone simply
 * moves them. It draws every frame while it is on screen, so the
 * connections keep moving through scrolling and zooming alike. It also tells
 * the page, as `--tiers` on `track`, how far in the partner tiers are.
 * `timeline` says where in the stage the world is.
 */
export function createMapStage(parts: {
	track: HTMLElement;
	canvas: HTMLCanvasElement;
	anchor: HTMLElement;
	labels: HTMLElement;
	timeline: () => Timeline;
}) {
	const { track, canvas, anchor, labels, timeline } = parts;
	let renderer: MapRenderer | null | undefined;
	let size: Size = { width: 0, height: 0 };
	let progress = 0;
	let isVisible = false;
	let isFresh = false;
	let frame = 0;
	function render(time: number) {
		if (renderer === undefined) {
			renderer = createMapRenderer(canvas);
			if (renderer) size = renderer.fit();
		}
		if (!renderer) return;
		const slot = track.querySelector("[data-map-slot]");
		if (!slot) return;
		const own = canvas.getBoundingClientRect();
		const start = boxCamera(
			within(anchor.getBoundingClientRect(), own, size)
		);
		const { world } = phasesOf(progress, timeline());
		const view = viewAt(clamp01(world / ZOOM_LENGTH), {
			start,
			fit: within(slot.getBoundingClientRect(), own, size),
		});
		renderer.draw(mapFrame(view, time, false));
		placeLabels(labels, view, time);
	}
	function tick(time: number) {
		if (!isFresh) render(time);
		isFresh = false;
		frame = requestAnimationFrame(tick);
	}
	function setTiers() {
		const { world } = phasesOf(progress, timeline());
		const shown = tiersOf(world);
		if (world <= 0) track.style.removeProperty("--tiers");
		else track.style.setProperty("--tiers", String(shown));
		if (shown > 0) track.dataset.tiers = tierUp(shown);
		else delete track.dataset.tiers;
	}
	const watcher =
		typeof IntersectionObserver === "undefined"
			? undefined
			: new IntersectionObserver(([entry]) => {
					isVisible = entry.isIntersecting;
					cancelAnimationFrame(frame);
					frame = isVisible ? requestAnimationFrame(tick) : 0;
				});
	watcher?.observe(canvas);
	return {
		/** Called with each new scroll progress, in the same frame the page's own motion moves. */
		update(next: number) {
			progress = next;
			setTiers();
			if (!isVisible) return;
			render(performance.now());
			isFresh = true;
		},
		resize() {
			if (renderer) size = renderer.fit();
		},
		dispose() {
			watcher?.disconnect();
			cancelAnimationFrame(frame);
			renderer?.dispose();
			track.style.removeProperty("--tiers");
			delete track.dataset.tiers;
		},
	};
}
