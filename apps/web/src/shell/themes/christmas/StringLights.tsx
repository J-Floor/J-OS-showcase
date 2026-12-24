import { For, type JSX, createEffect, on, onCleanup } from "solid-js";

import {
	advancePendulum,
	isPendulumAtRest,
	type Pendulum,
} from "../../../lib/pendulum.ts";
import { prefersReducedMotion } from "../../../lib/prefersReducedMotion.ts";
import { randomBetween } from "../../../lib/randomBetween.ts";
import { MS_PER_SECOND } from "../../../shared/time.ts";

import { listenForMotion } from "./listenForMotion.ts";
import styles from "./StringLights.module.scss";

type RootProps = { root: () => HTMLElement | undefined };

/** One tile of the garland: a swag of wire between two hooks, three bulbs. */
const TILE_WIDTH = 86;
const TILE_HEIGHT = 26;
const TILE_COUNT = 40;
const WIRE_TOP = 3;
const WIRE_SAG = 22;
const LEFT_BULB = 0.2;
const MIDDLE_BULB = 0.5;
const RIGHT_BULB = 0.8;
const BULB_POSITIONS = [LEFT_BULB, MIDDLE_BULB, RIGHT_BULB];
const BULB_DROP = 6;
const BULB_RADIUS = 3.6;
const HOOK_WIDTH = 3;
const HOOK_HEIGHT = 4;
const BULB_TONES = 4;
const WIRE_STROKE = 1.5;
const HALF = 2;

/** How hard each swag is pulled back to hanging straight, and how fast it
 *  stops. */
const PULL = 34;
const PULL_SPREAD_LOW = 0.75;
const PULL_SPREAD_HIGH = 1.25;
const DAMPING = 1.5;
/** A scroll of one pixel pushes a swag this much, in radians per second. */
const KICK = 0.022;
const KICK_SPREAD_LOW = 0.6;
const KICK_SPREAD_HIGH = 1.2;
const MAX_SPEED = 5;
const RADIANS_TO_DEGREES = 57.3;
const MAX_FRAME_SECONDS = 0.05;

type Bulb = {
	element: SVGGElement | undefined;
	x: number;
	y: number;
	tone: number;
};

type Swag = {
	pendulum: Pendulum;
	pull: number;
	bulbs: Bulb[];
};

/** Height of the wire at `fraction` across the tile: the quadratic curve. */
function wireY(fraction: number): number {
	const rest = 1 - fraction;
	return (
		rest * rest * WIRE_TOP +
		2 * fraction * rest * WIRE_SAG +
		fraction * fraction * WIRE_TOP
	);
}

function bulbPoints(): { x: number; y: number }[] {
	return BULB_POSITIONS.map((fraction) => ({
		x: fraction * TILE_WIDTH,
		y: wireY(fraction),
	}));
}

const BULB_HOOKS = bulbPoints();

/** Turns each swag's bulbs about their hooks to the swag's angle. */
function showSwags(swags: Swag[]): void {
	for (const swag of swags) {
		const degrees = swag.pendulum.angle * RADIANS_TO_DEGREES;
		for (const { element, x, y } of swag.bulbs)
			element?.setAttribute(
				"transform",
				`rotate(${degrees.toFixed(1)} ${x} ${y})`
			);
	}
}

/** Starts every swag at rest, and says so. */
function stillSwags(swags: Swag[]): void {
	for (const swag of swags) {
		swag.pendulum.angle = 0;
		swag.pendulum.speed = 0;
	}
	showSwags(swags);
}

/** A swag's bulbs: their hooks, and the tone each one is. */
function bulbsOf(index: number, swag: Swag): void {
	BULB_HOOKS.forEach((hook, bulb) => {
		swag.bulbs.push({
			element: undefined,
			x: hook.x,
			y: hook.y,
			tone: (index * BULB_HOOKS.length + bulb) % BULB_TONES,
		});
	});
}

function Tile(props: { swag: Swag }): JSX.Element {
	return (
		<svg
			class={styles.tile}
			viewBox={`0 0 ${TILE_WIDTH} ${TILE_HEIGHT}`}
			aria-hidden="true"
		>
			<path
				class={styles.wire}
				d={`M0 ${WIRE_TOP}Q${TILE_WIDTH / HALF} ${WIRE_SAG} ${TILE_WIDTH} ${WIRE_TOP}`}
				stroke-width={WIRE_STROKE}
			/>
			<For each={props.swag.bulbs}>
				{(bulb) => (
					<g
						ref={(element) => {
							bulb.element = element;
						}}
					>
						<rect
							class={styles.hook}
							x={bulb.x - HOOK_WIDTH / HALF}
							y={bulb.y - 1}
							width={HOOK_WIDTH}
							height={HOOK_HEIGHT}
						/>
						<circle
							class={styles.bulb}
							data-tone={bulb.tone}
							cx={bulb.x}
							cy={bulb.y + BULB_DROP}
							r={BULB_RADIUS}
						/>
					</g>
				)}
			</For>
		</svg>
	);
}

/** The frame loop: kicks the swags, and runs until every one is at rest. */
type Swing = {
	/** Adds a push, in pixels of travel, to the next frame's kick. */
	add: (distance: number) => void;
	stop: () => void;
};

function createSwing(swags: Swag[]): Swing {
	let frame: number | undefined;
	let previous: number | undefined;
	/** Travel that arrived since the last frame, summed over its events. */
	let pending = 0;

	function kick(distance: number): void {
		if (prefersReducedMotion()) return;
		swags.forEach((swag, index) => {
			const side = index % 2 === 1 ? 1 : -1;
			const push =
				distance *
				KICK *
				side *
				randomBetween(KICK_SPREAD_LOW, KICK_SPREAD_HIGH);
			const speed = swag.pendulum.speed + push;
			swag.pendulum.speed = Math.max(
				-MAX_SPEED,
				Math.min(MAX_SPEED, speed)
			);
		});
	}

	function request(): void {
		frame ??= requestAnimationFrame(tick);
	}

	function tick(now: number): void {
		frame = undefined;
		const seconds =
			previous === undefined
				? 0
				: Math.min(MAX_FRAME_SECONDS, (now - previous) / MS_PER_SECOND);
		previous = now;
		if (pending !== 0) {
			kick(pending);
			pending = 0;
		}
		if (prefersReducedMotion()) {
			stillSwags(swags);
			return;
		}
		for (const swag of swags) {
			if (isPendulumAtRest(swag.pendulum)) {
				swag.pendulum.angle = 0;
				swag.pendulum.speed = 0;
				continue;
			}
			advancePendulum(swag.pendulum, seconds, {
				pull: swag.pull,
				damping: DAMPING,
			});
		}
		showSwags(swags);
		if (swags.some((swag) => !isPendulumAtRest(swag.pendulum))) request();
	}

	return {
		add(distance) {
			if (distance === 0) return;
			pending += distance;
			request();
		},
		stop() {
			if (frame !== undefined) cancelAnimationFrame(frame);
		},
	};
}

/** The garland's swing under `root`. Returns what stops it. */
function swingLights(root: HTMLElement, swags: Swag[]): () => void {
	const swing = createSwing(swags);
	const stopListening = listenForMotion(root, (distance) => {
		swing.add(distance);
	});
	return () => {
		stopListening();
		swing.stop();
	};
}

/** The string of lights under the top bar. It swings when the page scrolls,
 *  and it lets presses and scrolls pass through. */
export function StringLights(props: RootProps): JSX.Element {
	const swags: Swag[] = Array.from({ length: TILE_COUNT }, (_, index) => {
		const swag: Swag = {
			pendulum: { angle: 0, speed: 0 },
			pull: PULL * randomBetween(PULL_SPREAD_LOW, PULL_SPREAD_HIGH),
			bulbs: [],
		};
		bulbsOf(index, swag);
		return swag;
	});
	createEffect(
		on(
			() => props.root(),
			(root) => {
				if (!root) return;
				const stop = swingLights(root, swags);
				onCleanup(stop);
			}
		)
	);
	return (
		<div class={styles.lights} aria-hidden="true">
			<For each={swags}>{(swag) => <Tile swag={swag} />}</For>
		</div>
	);
}
