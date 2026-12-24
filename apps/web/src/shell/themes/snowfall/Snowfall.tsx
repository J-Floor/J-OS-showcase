import { createMediaQuery, PHONE_QUERY } from "@j-os/design-system";
import { createEffect, on, onCleanup, type Accessor } from "solid-js";

import { REDUCED_MOTION_QUERY } from "../../../lib/prefersReducedMotion.ts";
import { MS_PER_SECOND } from "../../../shared/time.ts";

import { drawSnow, type SnowColours } from "./drawSnow.ts";
import { trackLedges, type LedgeRule, type Scroll } from "./ledges.ts";
import { createPile, fill, resizePile, shed, type Pile } from "./pile.ts";
import styles from "./Snowfall.module.scss";
import {
	createSnowField,
	type Conditions,
	type Ledge,
	type SnowField,
} from "./snowField.ts";

type SnowfallProps = {
	root: () => HTMLElement | undefined;
	ledges: readonly LedgeRule[];
	groundCap: number;
	colours: SnowColours;
	conditions: () => Conditions;
};

type Engine = {
	root: HTMLElement;
	canvas: HTMLCanvasElement;
	isPhone: Accessor<boolean>;
	isReduced: Accessor<boolean>;
};

const THEME_ATTRIBUTE = "data-theme";
const GROUND_ID = 0;
const MAX_PIXEL_RATIO = 2;
const MAX_FRAME_MS = 50;
const SETTLE_MS = 600;
const REMEASURE_MS = 500;
const CLICK_SHARE = 0.94;
const MAX_SCROLL_SHARE = 0.5;
const SCROLL_PER_SHARE = 600;

/** Sizes the canvas to the window, and says the size. */
function fitCanvas(
	canvas: HTMLCanvasElement,
	context: CanvasRenderingContext2D,
	field: SnowField
) {
	let size = { width: 0, height: 0, ratio: 0 };
	return () => {
		const width = window.innerWidth;
		const height = window.innerHeight;
		const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
		if (
			size.width !== width ||
			size.height !== height ||
			size.ratio !== ratio
		) {
			size = { width, height, ratio };
			canvas.width = width * ratio;
			canvas.height = height * ratio;
			context.setTransform(ratio, 0, 0, ratio, 0, 0);
			field.resize(width, height);
		}
		return size;
	};
}

/** The bottom of the window as a ledge. It keeps its snow. */
function keepGround(cap: number) {
	let ground: { pile: Pile; width: number } | undefined;
	return (width: number, height: number): Ledge => {
		if (!ground)
			ground = {
				pile: createPile(width, cap, { slides: false }),
				width,
			};
		else if (ground.width !== width)
			ground = { pile: resizePile(ground.pile, width), width };
		return {
			id: GROUND_ID,
			x: 0,
			y: height,
			width,
			clipTop: 0,
			clipBottom: height,
			pile: ground.pile,
		};
	};
}

/** Knocks a share of a ledge's snow off. Under reduced motion nothing falls: a
 * lump with no loop would hang in the air. */
function shake(
	ledge: Ledge,
	share: number,
	field: SnowField,
	isReduced: boolean
): void {
	const fallen = shed(ledge.pile, share);
	const isInSight = ledge.y >= ledge.clipTop && ledge.y <= ledge.clipBottom;
	if (isInSight && !isReduced) field.drop(ledge, fallen);
}

/** Under reduced motion a scroll shakes nothing. */
function shakeScrolled(
	scrolls: Scroll[],
	field: SnowField,
	isReduced: boolean
): void {
	if (isReduced) return;
	for (const { distance, ledges } of scrolls) {
		const share = Math.min(MAX_SCROLL_SHARE, distance / SCROLL_PER_SHARE);
		for (const ledge of ledges) shake(ledge, share, field, false);
	}
}

/** Fills each pile once, for a picture that stands still, and empties it again
 * once snow falls: full piles would all slide together. */
function keepFull() {
	const filled = new WeakSet<Pile>();
	return {
		fill(ledges: Ledge[]): void {
			for (const { pile } of ledges) {
				if (filled.has(pile)) continue;
				fill(pile);
				filled.add(pile);
			}
		},
		empty(ledges: Ledge[]): void {
			for (const { pile } of ledges)
				if (filled.delete(pile)) pile.heights.fill(0);
		},
	};
}

function painter(
	context: CanvasRenderingContext2D,
	field: SnowField,
	colours: SnowColours
) {
	return (
		size: { width: number; height: number },
		ledges: Ledge[],
		isStill: boolean
	): void => {
		drawSnow(context, {
			...size,
			colours,
			isLight:
				document.documentElement.getAttribute(THEME_ATTRIBUTE) !==
				"dark",
			ledges,
			flakes: isStill ? [] : field.flakes,
			lumps: isStill ? [] : field.lumps,
		});
	};
}

/** Listens for what calls for a redraw with nothing having moved: a click on a
 * ledge, or a theme switch. Returns what stops it. */
function listenForRedraws(
	root: HTMLElement,
	onClick: (target: Element) => void,
	onTheme: () => void
): () => void {
	const listening = new AbortController();
	root.addEventListener(
		"click",
		(event) => {
			if (event.target instanceof Element) onClick(event.target);
		},
		{ passive: true, signal: listening.signal }
	);
	const theme = new MutationObserver(onTheme);
	theme.observe(document.documentElement, {
		attributeFilter: [THEME_ATTRIBUTE],
	});
	return () => {
		listening.abort();
		theme.disconnect();
	};
}

/** When to read the ledges again: after something may have moved, on every
 * frame while it goes on moving, and, while snow falls, now and then for what
 * moved with nothing to tell. */
function scheduleMeasures() {
	let isDirty = true;
	let isStartingToMove = false;
	let movingUntil = 0;
	let measuredAt = 0;
	return {
		markDirty(isMoving: boolean): void {
			isDirty = true;
			isStartingToMove ||= isMoving;
		},
		isDue(now: number, isFalling: boolean): boolean {
			if (isStartingToMove) movingUntil = now + SETTLE_MS;
			isStartingToMove = false;
			const isDue =
				isDirty ||
				now < movingUntil ||
				(isFalling && now - measuredAt >= REMEASURE_MS);
			if (isDue) measuredAt = now;
			isDirty = false;
			return isDue;
		},
	};
}

/** The loop behind the canvas. Returns what stops it. */
function startSnow(
	props: SnowfallProps,
	{ root, canvas, isPhone, isReduced }: Engine
): () => void {
	const context = canvas.getContext("2d");
	if (!context) return () => {};
	const field = createSnowField();
	const fit = fitCanvas(canvas, context, field);
	const groundOf = keepGround(props.groundCap);
	const paint = painter(context, field, props.colours);
	const full = keepFull();
	const measures = scheduleMeasures();
	let ledges: Ledge[] = [];
	let size = { width: 0, height: 0 };
	let frame: number | undefined;
	let previous: number | undefined;
	let clicked: number | undefined;

	function request(): void {
		frame ??= requestAnimationFrame(tick);
	}

	function markDirty(isMoving: boolean): void {
		measures.markDirty(isMoving);
		request();
	}

	const tracker = trackLedges({
		root,
		rules: props.ledges,
		onDirty: markDirty,
	});

	function measure(): void {
		ledges = tracker.measure();
		size = fit();
		if (!isPhone()) ledges.push(groundOf(size.width, size.height));
		field.setLedges(ledges);
	}

	function fall(now: number): void {
		full.empty(ledges);
		const elapsed = Math.min(MAX_FRAME_MS, now - (previous ?? now));
		previous = now;
		field.setConditions(props.conditions());
		field.step(elapsed / MS_PER_SECOND, now / MS_PER_SECOND);
		request();
	}

	function tick(now: number): void {
		frame = undefined;
		if (measures.isDue(now, !isReduced())) measure();
		const hit = ledges.find((ledge) => ledge.id === clicked);
		clicked = undefined;
		if (hit) shake(hit, CLICK_SHARE, field, isReduced());
		shakeScrolled(tracker.takeScrolls(), field, isReduced());
		const isStill = isReduced();
		if (isStill) full.fill(ledges);
		else fall(now);
		paint(size, ledges, isStill);
	}

	function click(target: Element): void {
		clicked = tracker.ledgeOf(target)?.id;
		if (clicked !== undefined) request();
	}
	const stopListening = listenForRedraws(root, click, request);

	createEffect(
		on([isPhone, isReduced], () => {
			previous = undefined;
			markDirty(false);
		})
	);

	return () => {
		if (frame !== undefined) cancelAnimationFrame(frame);
		stopListening();
		tracker.dispose();
	};
}

/** Snow over the window: it falls, piles up on the elements under `root` that
 * match a rule, and shakes off them on a click or a scroll. */
export function Snowfall(props: SnowfallProps) {
	let canvas: HTMLCanvasElement | undefined;
	const isPhone = createMediaQuery(PHONE_QUERY);
	const isReduced = createMediaQuery(REDUCED_MOTION_QUERY);

	createEffect(
		on(
			() => props.root(),
			(root) => {
				if (!root || !canvas) return;
				onCleanup(
					startSnow(props, { root, canvas, isPhone, isReduced })
				);
			}
		)
	);

	return (
		<canvas
			class={styles.snow}
			aria-hidden="true"
			ref={(element) => {
				canvas = element;
			}}
		/>
	);
}
