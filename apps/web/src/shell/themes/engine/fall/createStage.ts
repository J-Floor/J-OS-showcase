import { createMediaQuery, PHONE_QUERY, type Theme } from "@j-os/design-system";
import {
	createComputed,
	createEffect,
	createRoot,
	on,
	type Accessor,
} from "solid-js";

import { REDUCED_MOTION_QUERY } from "../../../../lib/prefersReducedMotion.ts";
import { MS_PER_SECOND } from "../../../../shared/time.ts";
import type { Conditions, Fall, Stage } from "../look.ts";

import type { Frame } from "./draw.ts";
import {
	litterFalling,
	snowFalling,
	splashFalling,
	type Falling,
} from "./falling.ts";
import { isInSight, type Ledge } from "./landing.ts";
import type { LedgeRule } from "./ledges.ts";
import { trackLedges } from "./ledges.ts";
import { isControl, scheduleMeasures } from "./schedule.ts";
import { createSparks, type Sparks, type Thrown } from "./sparks.ts";
import { GROUND_CAP, keepGround, SURFACES, surfaceOf } from "./surfaces.ts";

export type StageOptions = {
	root: HTMLElement;
	canvas: HTMLCanvasElement;
	theme: Accessor<Theme>;
	now: Accessor<Date>;
	fall: Accessor<Fall | undefined>;
	conditions: Accessor<Conditions>;
	/** The landing rules and the ground's cap. Defaults to the page's. */
	landing?: { rules: readonly LedgeRule[]; groundCap: number } | undefined;
};

const MAX_PIXEL_RATIO = 2;
const MAX_FRAME_MS = 50;
const CLICK_SHARE = 0.94;
const MAX_SCROLL_SHARE = 0.5;
const SCROLL_PER_SHARE = 600;

function makeFalling(
	next: Fall,
	isLight: () => boolean,
	throwSparks: (sparks: readonly Thrown[]) => void
): Falling {
	if (next.lands === "pile") return snowFalling(next);
	if (next.lands === "splash")
		return splashFalling(next, isLight, throwSparks);
	return litterFalling(next, throwSparks);
}

function doNothing(): void {
	// There is nothing in the air and nothing on a surface.
}

/** Stands in while nothing falls. */
const NOTHING_FALLING: Falling = {
	resize: doNothing,
	setConditions: doNothing,
	setLedges: doNothing,
	step: doNothing,
	paintAir: doNothing,
	paintSurfaces: doNothing,
	shake: doNothing,
	fill: doNothing,
	empty: doNothing,
};

type Size = { width: number; height: number };

/** Returns what sizes the canvas to the window, tells `onResize` when that
 *  changed it, and says the size. */
function fitToWindow(
	canvas: HTMLCanvasElement,
	context: CanvasRenderingContext2D | null,
	onResize: (size: Size) => void
): () => Size {
	let size = { width: 0, height: 0, ratio: 0 };
	return () => {
		const width = window.innerWidth;
		const height = window.innerHeight;
		const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
		const isSame =
			size.width === width &&
			size.height === height &&
			size.ratio === ratio;
		if (isSame) return size;
		size = { width, height, ratio };
		canvas.width = width * ratio;
		canvas.height = height * ratio;
		context?.setTransform(ratio, 0, 0, ratio, 0, 0);
		onResize(size);
		return size;
	};
}

/** Draws what is in the air, then what lies on the surfaces. Nothing is in the
 *  air of a still picture but the sparks it is made of. */
function paint(
	painting: Frame,
	shown: {
		falling: Falling;
		sparks: Sparks;
		ledges: readonly Ledge[];
		isStill: boolean;
	}
): void {
	painting.context.clearRect(0, 0, painting.width, painting.height);
	if (!shown.isStill) shown.falling.paintAir(painting);
	shown.sparks.draw(painting.context);
	shown.falling.paintSurfaces(painting, shown.ledges);
}

/** The milliseconds since the frame before, none for the first, and never so
 *  many that things jump. */
function elapsedSince(previous: number | undefined, now: number): number {
	return Math.min(MAX_FRAME_MS, now - (previous ?? now));
}

/** The share of its load that a scroll of that length shakes off a surface. */
function scrollShare(distance: number): number {
	return Math.min(MAX_SCROLL_SHARE, distance / SCROLL_PER_SHARE);
}

/** Calls `press` for each press under `root` that no control of the app takes.
 *  Returns what stops it. */
function listenForFreePresses(
	root: HTMLElement,
	press: (x: number, y: number) => void
): () => void {
	function listener(event: MouseEvent): void {
		if (!isControl(event.target, root)) press(event.clientX, event.clientY);
	}
	root.addEventListener("click", listener, { passive: true });
	return () => {
		root.removeEventListener("click", listener);
	};
}

/** The shared canvas over the window: it draws what falls and lies, and runs
 * its loop only while something needs it. The loop is one closure over its
 * state (the canvas, the ledges, the sparks), which is why it is long. */
/* oxlint-disable max-lines-per-function -- the loop is one closure over the canvas, ledges and sparks; splitting it means threading that state through parameters. */
export function createStage(
	options: StageOptions
): Stage & { dispose(): void } {
	return createRoot((disposeRoot) => {
		const { root, canvas, theme, now, fall, conditions } = options;
		const landing = options.landing ?? {
			rules: SURFACES,
			groundCap: GROUND_CAP,
		};
		const context = canvas.getContext("2d");
		const isPhone = createMediaQuery(PHONE_QUERY);
		const isReduced = createMediaQuery(REDUCED_MOTION_QUERY);
		function isLight(): boolean {
			return theme() === "light";
		}
		const sparks = createSparks();
		const surfacePlacers = new Set<() => void>();
		const frameSteps = new Set<(seconds: number, time: number) => void>();
		const groundOf = keepGround(landing.groundCap);
		const measures = scheduleMeasures();
		const tracker = trackLedges({
			root,
			rules: landing.rules,
			onDirty: markDirty,
		});
		const listening = new AbortController();
		let falling = NOTHING_FALLING;
		let ledges: Ledge[] = [];
		let size: Size = { width: 0, height: 0 };
		const fit = fitToWindow(canvas, context, (next) => {
			falling.resize(next.width, next.height);
		});
		let frame: number | undefined;
		let previous: number | undefined;
		let clicked: number | undefined;

		function request(): void {
			if (!document.hidden) frame ??= requestAnimationFrame(tick);
		}

		function markDirty(isMoving: boolean): void {
			measures.markDirty(isMoving);
			request();
		}

		function measure(): void {
			ledges = tracker.measure();
			size = fit();
			if (!isPhone()) ledges.push(groundOf(size.width, size.height));
			falling.setLedges(ledges);
			for (const place of surfacePlacers) place();
		}

		/** A new fall clears what the old one left: its snow piles and litter. */
		function startFalling(next: Fall | undefined): void {
			falling = next
				? makeFalling(next, isLight, (list) => {
						sparks.throw(list);
					})
				: NOTHING_FALLING;
			for (const ledge of ledges) ledge.pile.heights.fill(0);
			falling.resize(size.width, size.height);
			falling.setLedges(ledges);
			previous = undefined;
		}

		function advance(now: number): void {
			falling.empty(ledges);
			const elapsed = elapsedSince(previous, now);
			previous = now;
			const seconds = elapsed / MS_PER_SECOND;
			const time = now / MS_PER_SECOND;
			falling.setConditions(conditions());
			falling.step(seconds, time);
			sparks.step(seconds, size.height);
			for (const step of frameSteps) step(seconds, time);
		}

		function needsFrames(): boolean {
			return (
				falling !== NOTHING_FALLING ||
				sparks.count > 0 ||
				frameSteps.size > 0
			);
		}

		/** A click sheds its surface, and each scroll sheds the surfaces it moved. */
		function knock(isStill: boolean): void {
			const hit = ledges.find((ledge) => ledge.id === clicked);
			clicked = undefined;
			if (hit)
				falling.shake(hit, CLICK_SHARE, isInSight(hit) && !isStill);
			// Taken also when still, so that nothing is left to shake off later.
			for (const scroll of tracker.takeScrolls()) {
				if (isStill) continue;
				const share = scrollShare(scroll.distance);
				for (const ledge of scroll.ledges)
					falling.shake(ledge, share, isInSight(ledge));
			}
		}

		function tick(now: number): void {
			frame = undefined;
			const isStill = isReduced();
			if (measures.isDue(now, !isStill)) measure();
			knock(isStill);
			if (isStill) {
				falling.fill(ledges);
			} else advance(now);
			if (context)
				paint(
					{ context, ...size, isLight: isLight() },
					{ falling, sparks, ledges, isStill }
				);
			if (!isStill && needsFrames()) request();
		}

		root.addEventListener(
			"click",
			(event) => {
				if (!(event.target instanceof Element)) return;
				clicked = tracker.ledgeOf(event.target)?.id;
				if (clicked !== undefined) request();
			},
			{ passive: true, signal: listening.signal }
		);
		function onVisible(): void {
			if (!document.hidden) request();
		}
		document.addEventListener("visibilitychange", onVisible);

		// Before the looks draw their still picture, which is made of sparks too.
		createComputed(
			on(
				isReduced,
				() => {
					sparks.clear();
				},
				{ defer: true }
			)
		);
		createEffect(
			on(fall, (next) => {
				startFalling(next);
				markDirty(false);
			})
		);
		createEffect(
			on([isPhone, isReduced, theme], () => {
				previous = undefined;
				markDirty(false);
			})
		);

		return {
			root,
			theme,
			isStill: isReduced,
			now,
			surfaces: () => ledges.map((ledge) => surfaceOf(ledge)),
			onSurfaces(place) {
				surfacePlacers.add(place);
				markDirty(false);
				return () => {
					surfacePlacers.delete(place);
				};
			},
			throwSparks(list) {
				sparks.throw(list);
				request();
			},
			clearSparks() {
				sparks.clear();
				request();
			},
			onFrame(step) {
				frameSteps.add(step);
				request();
				return () => {
					frameSteps.delete(step);
				};
			},
			onFreePress: (press) => listenForFreePresses(root, press),
			dispose() {
				if (frame !== undefined) cancelAnimationFrame(frame);
				frame = undefined;
				listening.abort();
				document.removeEventListener("visibilitychange", onVisible);
				tracker.dispose();
				disposeRoot();
			},
		};
	});
}
/* oxlint-enable max-lines-per-function */
