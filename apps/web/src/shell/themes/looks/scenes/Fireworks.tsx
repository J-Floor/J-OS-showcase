import type { Theme } from "@j-os/design-system";
import { onCleanup, onMount, type JSX } from "solid-js";

import { FULL_TURN } from "../../../../lib/fullTurn.ts";
import { randomBetween } from "../../../../lib/randomBetween.ts";
import type { Spark, Stage } from "../../engine/look.ts";
import { sizeOf } from "../../engine/size.ts";

/** A scheme's colours: the body of a burst, and the accent every third spark
 *  takes. Each theme has its own, deeper for light and lighter for dark. */
type SchemeColours = Record<
	Theme,
	{ body: readonly string[]; accent: readonly string[] }
>;

const RED = "#e8252c";
const SPARKS_DARK = ["#ff5a4d", "#ffd23f", "#4fb0ff", "#7be07b", "#ff7ad1"];
const SPARKS_LIGHT = ["#cf1f2e", "#c46f00", "#1561c4", "#16803f", "#b01a80"];

/** 1 August: red bursts, white in the dark and gold in the light. */
const NATIONAL_DAY_COLOURS: SchemeColours = {
	dark: { body: [RED], accent: ["#fff"] },
	light: { body: [RED], accent: ["#b98700"] },
};

/** New Year: every colour of the sparks. */
const NEW_YEAR_COLOURS: SchemeColours = {
	dark: { body: SPARKS_DARK, accent: SPARKS_DARK },
	light: { body: SPARKS_LIGHT, accent: SPARKS_LIGHT },
};

const ROCKET_RISE = 430;
const ROCKET_SPREAD = 8;
const ROCKET_DRIFT = 30;
const ROCKET_GRAVITY = 20;
const ROCKET_FADE = 2.6;
const ROCKET_GAP_MIN = 0.9;
const ROCKET_GAP_MAX = 2.4;
const LAUNCH_FROM = 0.12;
const LAUNCH_TO = 0.92;
const APEX_FROM = 0.1;
const APEX_TO = 0.5;
const BURST_SPARKS = 46;
const BURST_SPEED = 170;
const BURST_GRAVITY = 70;
const BURST_FADE = 0.62;
const BURST_DRAG = 1.3;
const BURST_SHARE_MIN = 0.55;
const BURST_RADIUS_MIN = 1.4;
const BURST_RADIUS_MAX = 2.6;
const LIGHT_RADIUS_EXTRA = 0.7;
const ACCENT_EVERY = 3;

/** The rocket's trail, by theme: its dot and its radius. */
const ROCKET = {
	dark: { colour: "#ffb84d", radius: 1.3 },
	light: { colour: "#c25e00", radius: 1.8 },
} as const;

/** The still picture: three rings, each at a point of the stage (fractions of
 *  width and height) with a radius in pixels. */
const STILL_RINGS = [
	{ x: 0.25, y: 0.25, radius: 60 },
	{ x: 0.6, y: 0.4, radius: 45 },
	{ x: 0.82, y: 0.2, radius: 70 },
] as const;
const STILL_SPARKS = 20;
const STILL_DOT = 2;
const STILL_RING_SHARE = 0.75;

type Rocket = { x: number; y: number; apex: number };

function pick(values: readonly string[]): string {
	return values[Math.floor(randomBetween(0, values.length))] ?? values[0];
}

function burst(
	stage: Stage,
	colours: SchemeColours,
	x: number,
	y: number
): void {
	const theme = stage.theme();
	const palette = colours[theme];
	const body = pick(palette.body);
	const accent = pick(palette.accent);
	const sparks: Spark[] = [];
	for (let index = 0; index < BURST_SPARKS; index += 1) {
		const angle = (index / BURST_SPARKS) * FULL_TURN;
		const speed = BURST_SPEED * randomBetween(BURST_SHARE_MIN, 1);
		sparks.push({
			x,
			y,
			velocityX: Math.cos(angle) * speed,
			velocityY: Math.sin(angle) * speed,
			radius:
				randomBetween(BURST_RADIUS_MIN, BURST_RADIUS_MAX) +
				(theme === "light" ? LIGHT_RADIUS_EXTRA : 0),
			colour: index % ACCENT_EVERY ? body : accent,
			gravity: BURST_GRAVITY,
			fade: BURST_FADE,
			drag: BURST_DRAG,
			hasTrail: true,
		});
	}
	stage.throwSparks(sparks);
}

function trail(stage: Stage, rocket: Rocket): Spark {
	const style = ROCKET[stage.theme()];
	return {
		x: rocket.x,
		y: rocket.y,
		velocityX: randomBetween(-ROCKET_SPREAD, ROCKET_SPREAD),
		velocityY: ROCKET_DRIFT,
		radius: style.radius,
		colour: style.colour,
		gravity: ROCKET_GRAVITY,
		fade: ROCKET_FADE,
	};
}

/** The one still picture: a ring of dots at each of three points. */
function drawStill(stage: Stage, colours: SchemeColours): void {
	const { width, height } = sizeOf(stage.root);
	const palette = colours[stage.theme()].body;
	const sparks: Spark[] = [];
	STILL_RINGS.forEach((ring, ringIndex) => {
		for (let index = 0; index < STILL_SPARKS; index += 1) {
			const angle = (index / STILL_SPARKS) * FULL_TURN;
			const distance = ring.radius * STILL_RING_SHARE;
			sparks.push({
				x: ring.x * width + Math.cos(angle) * distance,
				y: ring.y * height + Math.sin(angle) * distance,
				velocityX: 0,
				velocityY: 0,
				radius: STILL_DOT,
				colour: palette[ringIndex % palette.length] ?? "",
				gravity: 0,
				fade: 0,
			});
		}
	});
	stage.throwSparks(sparks);
}

/** Rockets go up from the bottom and burst at their apex, on every frame. Still,
 *  one picture of rings. */
function Fireworks(props: {
	stage: Stage;
	colours: SchemeColours;
}): JSX.Element {
	onMount(() => {
		if (props.stage.isStill()) {
			drawStill(props.stage, props.colours);
			onCleanup(() => {
				props.stage.clearSparks();
			});
			return;
		}
		let elapsed = 0;
		let nextLaunch = 0;
		let rockets: Rocket[] = [];
		// oxlint-disable-next-line solid-reactivity -- the frame loop lives as long as this mount, on the stage it was given
		const stop = props.stage.onFrame((seconds) => {
			elapsed += seconds;
			const { width, height } = sizeOf(props.stage.root);
			if (elapsed > nextLaunch) {
				nextLaunch =
					elapsed + randomBetween(ROCKET_GAP_MIN, ROCKET_GAP_MAX);
				rockets.push({
					x: randomBetween(width * LAUNCH_FROM, width * LAUNCH_TO),
					y: height,
					apex: randomBetween(height * APEX_FROM, height * APEX_TO),
				});
			}
			rockets = rockets.filter((rocket) => {
				rocket.y -= ROCKET_RISE * seconds;
				props.stage.throwSparks([trail(props.stage, rocket)]);
				if (rocket.y > rocket.apex) return true;
				burst(props.stage, props.colours, rocket.x, rocket.y);
				return false;
			});
		});
		onCleanup(stop);
	});

	return <></>;
}

/** 1 August: red, white and gold. */
export function NationalDayFireworks(props: { stage: Stage }): JSX.Element {
	return <Fireworks stage={props.stage} colours={NATIONAL_DAY_COLOURS} />;
}

/** New Year: every colour. */
export function NewYearFireworks(props: { stage: Stage }): JSX.Element {
	return <Fireworks stage={props.stage} colours={NEW_YEAR_COLOURS} />;
}
