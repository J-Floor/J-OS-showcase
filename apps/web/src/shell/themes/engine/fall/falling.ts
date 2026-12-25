import { randomBetween } from "../../../../lib/randomBetween.ts";
import type { Conditions, Fall, SchemeColour } from "../look.ts";

import {
	drawDrops,
	drawFlakes,
	drawFlutters,
	drawLying,
	drawPile,
	type Frame,
	type PileStyle,
} from "./draw.ts";
import { createDropField, type DropField, RAIN_DRIFT } from "./drops.ts";
import type { Ledge } from "./landing.ts";
import { createLitterField, type Litter } from "./litter.ts";
import { fill, shed, type Pile } from "./pile.ts";
import { createSnowField, type SnowField } from "./snow.ts";
import type { Thrown } from "./sparks.ts";

/** What is falling now, and what it does where it lands. The stage calls it
 *  every frame; nothing here knows the window or the loop. */
export type Falling = {
	resize(width: number, height: number): void;
	setConditions(conditions: Conditions): void;
	setLedges(ledges: Ledge[]): void;
	step(seconds: number, time: number): void;
	paintAir(frame: Frame): void;
	paintSurfaces(frame: Frame, ledges: readonly Ledge[]): void;
	/** Knocks a share off a surface. `canFall` says whether what comes off flies. */
	shake(ledge: Ledge, share: number, canFall: boolean): void;
	fill(ledges: readonly Ledge[]): void;
	empty(ledges: readonly Ledge[]): void;
};

type SnowFall = Extract<Fall, { lands: "pile" }>;
type SplashFall = Extract<Fall, { lands: "splash" }>;

const SPLASH_SPARKS = 2;
const SPLASH_SPREAD = 50;
const SPLASH_LIFT_MIN = 40;
const SPLASH_LIFT_MAX = 90;
const SPLASH_RADIUS = 1;
const SPLASH_GRAVITY = 520;
const SPLASH_OPACITY = 0.7;
const SPLASH_FADE = 2.4;

/** The colour a scheme gives in the theme on show. */
function schemeOf(colour: SchemeColour, isLight: boolean): string {
	return colour[isLight ? "light" : "dark"];
}

/** Snow: flakes fall, pile up on the surfaces, and shake off them. */
export function snowFalling(fall: SnowFall): Falling {
	const field: SnowField = createSnowField();
	const filled = new WeakSet<Pile>();
	return {
		resize: (width, height) => {
			field.resize(width, height);
		},
		setConditions: (conditions) => {
			field.setConditions(conditions);
		},
		setLedges: (ledges) => {
			field.setLedges(ledges);
		},
		step: (seconds, time) => {
			field.step(seconds, time);
		},
		paintAir(frame) {
			drawFlakes(
				frame.context,
				field.flakes,
				field.lumps,
				schemeOf(fall.flake, frame.isLight)
			);
		},
		paintSurfaces(frame, ledges) {
			const style: PileStyle = {
				shade: schemeOf(fall.shade, frame.isLight),
				outline: frame.isLight ? fall.outline : undefined,
			};
			for (const ledge of ledges)
				drawPile(frame.context, ledge, frame, style);
		},
		shake(ledge, share, canFall) {
			const fallen = shed(ledge.pile, share);
			if (canFall) field.drop(ledge, fallen);
		},
		fill(ledges) {
			for (const { pile } of ledges) {
				if (filled.has(pile)) continue;
				fill(pile);
				filled.add(pile);
			}
		},
		empty(ledges) {
			for (const { pile } of ledges)
				if (filled.delete(pile)) pile.heights.fill(0);
		},
	};
}

/** Rain: drops fall slanted, and each one that lands throws two splashes and
 *  leaves no pile. */
export function splashFalling(
	fall: SplashFall,
	isLight: () => boolean,
	throwSparks: (sparks: readonly Thrown[]) => void
): Falling {
	const field: DropField = createDropField();
	let wind = 0;
	return {
		resize: (width, height) => {
			field.resize(width, height);
		},
		setConditions(conditions) {
			wind = conditions.wind;
			field.setConditions(conditions);
		},
		setLedges: (ledges) => {
			field.setLedges(ledges);
		},
		step(seconds) {
			field.step(seconds, (landing) => {
				const colour = schemeOf(fall.colour, isLight());
				throwSparks(
					Array.from({ length: SPLASH_SPARKS }, () => ({
						x: landing.x,
						y: landing.y - SPLASH_RADIUS,
						velocityX: randomBetween(-SPLASH_SPREAD, SPLASH_SPREAD),
						velocityY: -randomBetween(
							SPLASH_LIFT_MIN,
							SPLASH_LIFT_MAX
						),
						radius: SPLASH_RADIUS,
						colour,
						gravity: SPLASH_GRAVITY,
						fade: SPLASH_FADE,
						opacity: SPLASH_OPACITY,
					}))
				);
			});
		},
		paintAir(frame) {
			drawDrops(
				frame.context,
				field.drops,
				RAIN_DRIFT + wind,
				schemeOf(fall.colour, frame.isLight)
			);
		},
		paintSurfaces() {
			// Drops leave nothing on a surface.
		},
		shake() {
			// Nothing lies on a surface to shake off.
		},
		fill() {
			// Nothing lies on a surface to lay out for a still picture.
		},
		empty() {
			// Nothing lies on a surface to clear.
		},
	};
}

/** Litter: pieces lie on the surfaces, slide off, and fall on a click or a
 *  scroll. */
export function litterFalling(
	fall: Litter,
	throwSparks: (sparks: readonly Thrown[]) => void
): Falling {
	const field = createLitterField(fall);
	const isLeaf = fall.shape === "leaf";
	return {
		resize: (width, height) => {
			field.resize(width, height);
		},
		setConditions: (conditions) => {
			field.setConditions(conditions);
		},
		setLedges: (ledges) => {
			field.setLedges(ledges);
		},
		step(seconds, time) {
			throwSparks(field.step(seconds, time));
		},
		paintAir(frame) {
			drawFlutters(frame.context, field.flutters, fall.colours, isLeaf);
		},
		paintSurfaces(frame, ledges) {
			for (const ledge of ledges)
				drawLying(frame.context, ledge, frame, {
					pieces: field.lying(ledge),
					colours: fall.colours,
					isLeaf,
				});
		},
		shake(ledge, share, canFall) {
			throwSparks(field.shed(ledge, share, canFall));
		},
		fill(ledges) {
			for (const ledge of ledges) field.fill(ledge);
		},
		empty(ledges) {
			for (const ledge of ledges) field.empty(ledge);
		},
	};
}
