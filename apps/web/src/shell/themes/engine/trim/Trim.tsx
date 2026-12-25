import { createMediaQuery } from "@j-os/design-system";
import {
	type Accessor,
	For,
	type JSX,
	createEffect,
	on,
	onCleanup,
} from "solid-js";

import {
	advancePendulum,
	isPendulumAtRest,
	type Pendulum,
} from "../../../../lib/pendulum.ts";
import {
	prefersReducedMotion,
	REDUCED_MOTION_QUERY,
} from "../../../../lib/prefersReducedMotion.ts";
import { randomBetween } from "../../../../lib/randomBetween.ts";
import { MS_PER_SECOND } from "../../../../shared/time.ts";
import type { Trim as TrimLook } from "../look.ts";

import { listenForMotion } from "./listenForMotion.ts";
import styles from "./Trim.module.scss";

type TrimProps = {
	root: () => HTMLElement | undefined;
	trim: TrimLook;
	/** While it is windy, swags are pushed at random. */
	isWindy: Accessor<boolean>;
};

/** One swag of the trim: a wire between two hooks, three drawings on it. */
const TILE_WIDTH = 86;
const TILE_HEIGHT = 26;
const TILE_COUNT = 40;
const WIRE_TOP = 3;
const WIRE_SAG = 22;
const WIRE_STROKE = 1.5;
const LEFT_HOOK = 0.2;
const MIDDLE_HOOK = 0.5;
const RIGHT_HOOK = 0.8;
const HOOK_FRACTIONS = [LEFT_HOOK, MIDDLE_HOOK, RIGHT_HOOK];
/** The drawings' twinkle delays cycle through this many slots. */
const TWINKLE_SLOTS = 4;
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
/** While gusting, each swag gets a push this often per second, of this many
 *  radians per second. */
const GUST_CHANCE_PER_SECOND = 0.8;
const GUST_PUSH_LOW = 0.4;
const GUST_PUSH_HIGH = 1.5;
const RADIANS_TO_DEGREES = 57.3;
const MAX_FRAME_SECONDS = 0.05;

/** Height of the wire at `fraction` across the tile: the quadratic curve. */
function wireY(fraction: number): number {
	const rest = 1 - fraction;
	return (
		rest * rest * WIRE_TOP +
		2 * fraction * rest * WIRE_SAG +
		fraction * fraction * WIRE_TOP
	);
}

const HOOKS = HOOK_FRACTIONS.map((fraction) => ({
	x: fraction * TILE_WIDTH,
	y: wireY(fraction),
}));

type Hook = {
	element: SVGGElement | undefined;
	x: number;
	y: number;
	tone: string;
	slot: number;
};

type Swag = {
	pendulum: Pendulum;
	pull: number;
	hooks: Hook[];
};

/** The three drawings of swag `index`, in turn through the tones. */
function hooksOf(index: number, tones: readonly string[]): Hook[] {
	return HOOKS.map((hook, bulb) => {
		const drawing = index * HOOKS.length + bulb;
		return {
			element: undefined,
			x: hook.x,
			y: hook.y,
			tone: tones[drawing % tones.length] ?? "",
			slot: drawing % TWINKLE_SLOTS,
		};
	});
}

/** Turns a drawing about its hook, so it hangs at the swag's angle. */
function turnHook(hook: Hook, radians: number): void {
	const degrees = radians * RADIANS_TO_DEGREES;
	hook.element?.setAttribute(
		"transform",
		`translate(${hook.x.toFixed(2)} ${hook.y.toFixed(2)}) rotate(${degrees.toFixed(1)})`
	);
}

function showSwags(swags: Swag[]): void {
	for (const swag of swags)
		for (const hook of swag.hooks) turnHook(hook, swag.pendulum.angle);
}

/** Starts every swag at rest, and says so. */
function stillSwags(swags: Swag[]): void {
	for (const swag of swags) {
		swag.pendulum.angle = 0;
		swag.pendulum.speed = 0;
	}
	showSwags(swags);
}

function Tile(props: {
	swag: Swag;
	drawing: TrimLook["hanging"];
}): JSX.Element {
	// oxlint-disable-next-line solid-reactivity -- a tile keeps the drawing it was made with; a new look remounts the trim
	const Drawing = props.drawing;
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
			<For each={props.swag.hooks}>
				{(hook) => (
					<g
						style={{ "--d": hook.slot }}
						ref={(element) => {
							hook.element = element;
							turnHook(hook, props.swag.pendulum.angle);
						}}
					>
						<Drawing tone={hook.tone} />
					</g>
				)}
			</For>
		</svg>
	);
}

/** The frame loop: kicks and gusts the swags, and runs until every one is at
 *  rest, or for as long as the trim gusts. */
type Swing = {
	/** Adds a push, in pixels of travel, to the next frame's kick. */
	add: (distance: number) => void;
	/** Starts the frame loop if it is stopped. */
	request: () => void;
	stop: () => void;
};

function createSwing(swags: Swag[], isWindy: Accessor<boolean>): Swing {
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
		const isGusting = isWindy();
		for (const swag of swags) {
			if (isGusting && Math.random() < seconds * GUST_CHANCE_PER_SECOND)
				swag.pendulum.speed += randomBetween(
					GUST_PUSH_LOW,
					GUST_PUSH_HIGH
				);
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
		if (isGusting || swags.some((swag) => !isPendulumAtRest(swag.pendulum)))
			request();
	}

	return {
		add(distance) {
			if (distance === 0) return;
			pending += distance;
			request();
		},
		request,
		stop() {
			if (frame !== undefined) cancelAnimationFrame(frame);
		},
	};
}

/** The trim under `root`. It swings when the page scrolls, gusts while it
 *  is windy, and lets presses and scrolls pass through. */
export function Trim(props: TrimProps): JSX.Element {
	const isReduced = createMediaQuery(REDUCED_MOTION_QUERY);
	const swags: Swag[] = Array.from({ length: TILE_COUNT }, (_, index) => ({
		pendulum: { angle: 0, speed: 0 },
		pull: PULL * randomBetween(PULL_SPREAD_LOW, PULL_SPREAD_HIGH),
		// oxlint-disable-next-line solid-reactivity -- the swags are made once, from the tones the trim has when it mounts; a new look remounts it
		hooks: hooksOf(index, props.trim.tones),
	}));
	createEffect(
		on(
			() => props.root(),
			(root) => {
				if (!root) return;
				const swing = createSwing(swags, props.isWindy);
				const stopListening = listenForMotion(root, (distance) => {
					swing.add(distance);
				});
				createEffect(
					on(
						() => props.isWindy() && !isReduced(),
						(isGusting) => {
							if (isGusting) swing.request();
						}
					)
				);
				onCleanup(() => {
					stopListening();
					swing.stop();
				});
			}
		)
	);
	return (
		<div class={styles.trim} aria-hidden="true">
			<For each={swags}>
				{(swag) => <Tile swag={swag} drawing={props.trim.hanging} />}
			</For>
		</div>
	);
}
