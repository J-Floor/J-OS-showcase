import { randomBetween } from "../../../../lib/randomBetween.ts";
import type { Conditions, Fall } from "../look.ts";

import {
	countFor,
	crossedLedges,
	flatTop,
	GROUND_ID,
	indexLedges,
	isInSight,
	LANDING_DEPTH,
	spawnX,
	type Ledge,
	type LedgeBuckets,
} from "./landing.ts";
import type { Pile } from "./pile.ts";
import type { Thrown } from "./sparks.ts";

export type Litter = Extract<Fall, { lands: "litter" }>;

/** A piece that lies on a surface, `x` along it and `height` above it. */
export type Piece = {
	x: number;
	height: number;
	angle: number;
	colour: number;
};

/** A piece in the air. */
export type Flutter = {
	x: number;
	y: number;
	depth: number;
	speed: number;
	phase: number;
	sway: number;
	angle: number;
	colour: number;
};

type LitterField = {
	readonly flutters: readonly Flutter[];
	resize(width: number, height: number): void;
	setConditions(conditions: Conditions): void;
	setLedges(ledges: Ledge[]): void;
	/** Moves the pieces in the air. Returns the bits that slide off where they landed. */
	step(seconds: number, time: number): Thrown[];
	/** The pieces that lie on a surface. */
	lying(ledge: Ledge): readonly Piece[];
	/** Slides a share of a surface's pieces off. Only pieces in sight throw a bit. */
	shed(ledge: Ledge, share: number, isInSight: boolean): Thrown[];
	/** Lays out a surface's pieces once, for a still picture. */
	fill(ledge: Ledge): void;
	/** Clears the pieces that `fill` laid out. */
	empty(ledge: Ledge): void;
};

/** The pieces on one surface, how many it holds before it sheds, and whether
 *  `fill` has laid them out. */
type Lying = { pieces: Piece[]; breaksAt: number; isFilled: boolean };

/** The random draws a piece or a flutter takes, as ranges. */
const COLOUR_COUNT = 20;
const ANGLE_RANGE = 3;
const PIECE_SPACING = 5;
const LEAF_SPACING = 16;
const PIECE_SPAN = 8;
const MAX_PILE_HEIGHT = 7;
const MIN_BREAKS_AT = 0.6;
const MAX_BREAKS_AT = 0.95;
const OVERFLOW_BREAKS_AT = 0.5;
const MAX_OVERFLOW_BREAKS_AT = 1;
const GROUND_STACK = 2.4;
const OVERFLOW_SHARE = 0.85;
const SLIDE_SPEED_X = 50;
const SLIDE_SPEED_UP_MIN = 20;
const SLIDE_SPEED_UP_MAX = 120;
const SLIDE_RADIUS = 3;
const SLIDE_GRAVITY = 240;
const SLIDE_FADE = 0.5;
const SLIDE_SPIN = 6;
const STILL_SPACING = 7;
const STILL_HEIGHT = 5;

/** Flutters: the speed scale, the speed each depth adds, and the sway. */
const LITTER_SPEED = 1.5;
const FLUTTER_BASE_SPEED = 22;
const FLUTTER_DEPTH_SPEED = 42;
const MAX_PHASE = 6;
const MIN_SWAY = 0.5;
const MAX_SWAY = 1.4;
const SWAY_AMPLITUDE = 26;
const SWAY_TURN = 2;
const FLUTTER_START_Y = -12;
const FLUTTER_FLOOR_MARGIN = 14;
const FLUTTER_SIDE_MARGIN = 60;
const PAPER_DRIFT = 6;
const LEAF_DRIFT = 150;
const LEAF_GUST_BASE = 0.7;
const LEAF_GUST_SWING = 0.5;
const LEAF_GUST_SPEED = 0.7;

function colourIndex(random: () => number): number {
	return Math.floor(randomBetween(0, COLOUR_COUNT, random));
}

function pieceAt(random: () => number, x: number, height: number): Piece {
	return {
		x,
		height,
		angle: randomBetween(0, ANGLE_RANGE, random),
		colour: colourIndex(random),
	};
}

/** One surface's shed, with the litter it sheds from. */
type Shed = {
	state: Lying;
	ledge: Ledge;
	share: number;
	isVisible: boolean;
};

/** Slides a share of the pieces off. Only those in sight throw a bit. */
function slideOff(
	fall: Litter,
	random: () => number,
	{ state, ledge, share, isVisible }: Shed
): Thrown[] {
	const thrown: Thrown[] = [];
	const kept: Piece[] = [];
	for (const bit of state.pieces) {
		if (random() >= share) {
			kept.push(bit);
			continue;
		}
		if (!isVisible) continue;
		thrown.push({
			x: ledge.x + bit.x,
			y: ledge.y - bit.height,
			velocityX: randomBetween(-SLIDE_SPEED_X, SLIDE_SPEED_X, random),
			velocityY: -randomBetween(
				SLIDE_SPEED_UP_MIN,
				SLIDE_SPEED_UP_MAX,
				random
			),
			radius: SLIDE_RADIUS,
			colour: fall.colours[bit.colour % fall.colours.length],
			gravity: SLIDE_GRAVITY,
			fade: SLIDE_FADE,
			paper: {
				shape: fall.shape,
				spin: randomBetween(-SLIDE_SPIN, SLIDE_SPIN, random),
			},
		});
	}
	state.pieces = kept;
	return thrown;
}

/** The pieces on the surfaces: how they lie, slide off, and fill up. */
function createLying(fall: Litter, random: () => number) {
	const lyingOn = new WeakMap<Pile, Lying>();
	const spacing = fall.shape === "leaf" ? LEAF_SPACING : PIECE_SPACING;

	function stateOf(ledge: Ledge): Lying {
		let state = lyingOn.get(ledge.pile);
		if (!state) {
			state = {
				pieces: [],
				breaksAt: randomBetween(MIN_BREAKS_AT, MAX_BREAKS_AT, random),
				isFilled: false,
			};
			lyingOn.set(ledge.pile, state);
		}
		return state;
	}

	/** A piece lands at `x`. Too many, and the surface sheds, or on the ground
	 *  drops its oldest. */
	function landOn(ledge: Ledge, x: number): Thrown[] {
		const state = stateOf(ledge);
		const max = ledge.width / spacing;
		const height =
			random() *
			Math.min(MAX_PILE_HEIGHT, (state.pieces.length / max) * PIECE_SPAN);
		state.pieces.push(pieceAt(random, x - ledge.x, height));
		if (ledge.id === GROUND_ID) {
			if (state.pieces.length > max * GROUND_STACK) state.pieces.shift();
			return [];
		}
		if (state.pieces.length <= max * (state.breaksAt + OVERFLOW_BREAKS_AT))
			return [];
		state.breaksAt = randomBetween(
			OVERFLOW_BREAKS_AT,
			MAX_OVERFLOW_BREAKS_AT,
			random
		);
		return slideOff(fall, random, {
			state,
			ledge,
			share: OVERFLOW_SHARE,
			isVisible: isInSight(ledge),
		});
	}

	return {
		stateOf,
		landOn,
		/** Lays a surface's pieces out, once, for a still picture. */
		fill(ledge: Ledge): void {
			const state = stateOf(ledge);
			if (state.isFilled) return;
			state.isFilled = true;
			state.pieces = Array.from(
				{ length: Math.round(ledge.width / STILL_SPACING) },
				() =>
					pieceAt(
						random,
						randomBetween(0, ledge.width, random),
						randomBetween(0, STILL_HEIGHT, random)
					)
			);
		},
		empty(ledge: Ledge): void {
			const state = stateOf(ledge);
			if (state.isFilled) state.pieces = [];
			state.isFilled = false;
		},
	};
}

/** Where a flutter starts, by its own draws. */
function spawnFlutter(
	random: () => number,
	width: number,
	y: number,
	drift: number
): Flutter {
	const depth = random();
	return {
		x: spawnX(random, width, drift),
		y,
		depth,
		speed: FLUTTER_BASE_SPEED + depth * FLUTTER_DEPTH_SPEED,
		phase: randomBetween(0, MAX_PHASE, random),
		sway: randomBetween(MIN_SWAY, MAX_SWAY, random),
		angle: randomBetween(0, MAX_PHASE, random),
		colour: colourIndex(random),
	};
}

/** The window and the wind a flutter moves in. */
type Sky = {
	width: number;
	height: number;
	/** The sideways drift, in pixels a second, with the wind. */
	drift: number;
	isLeaf: boolean;
	buckets: LedgeBuckets;
	random: () => number;
};

/** Moves each flutter; one that lands, or leaves, is replaced at the top. */
function advanceFlutters(
	flutters: Flutter[],
	sky: Sky,
	{ seconds, time }: { seconds: number; time: number },
	landOn: (ledge: Ledge, x: number) => Thrown[]
): Thrown[] {
	const gust = sky.isLeaf
		? LEAF_GUST_BASE + LEAF_GUST_SWING * Math.sin(time * LEAF_GUST_SPEED)
		: 1;
	const thrown: Thrown[] = [];
	for (let index = 0; index < flutters.length; index++) {
		const flutter = flutters[index];
		const previousY = flutter.y;
		flutter.y += flutter.speed * LITTER_SPEED * seconds;
		flutter.x +=
			(Math.sin(time * flutter.sway + flutter.phase) * SWAY_AMPLITUDE +
				sky.drift * gust) *
			seconds;
		flutter.angle += flutter.sway * SWAY_TURN * seconds;
		let isDone =
			flutter.y > sky.height + FLUTTER_FLOOR_MARGIN ||
			flutter.x > sky.width + FLUTTER_SIDE_MARGIN;
		if (!isDone && flutter.depth > LANDING_DEPTH) {
			const ledge = crossedLedges(
				flutter,
				previousY,
				sky.buckets,
				flatTop
			).at(0);
			if (ledge) {
				thrown.push(...landOn(ledge, flutter.x));
				isDone = true;
			}
		}
		if (isDone)
			flutters[index] = spawnFlutter(
				sky.random,
				sky.width,
				FLUTTER_START_Y,
				sky.drift
			);
	}
	return thrown;
}

/** The litter that lies on surfaces and slides off them. */
export function createLitterField(
	fall: Litter,
	random: () => number = Math.random
): LitterField {
	const isLeaf = fall.shape === "leaf";
	const lying = createLying(fall, random);
	let width = 0;
	let height = 0;
	let conditions: Conditions = { intensity: 1, wind: 0 };
	let flutters: Flutter[] = [];
	let buckets: LedgeBuckets = new Map();

	function driftOf(): number {
		return (isLeaf ? LEAF_DRIFT : PAPER_DRIFT) + conditions.wind;
	}

	function fitCount(): void {
		const target = countFor(width, height, conditions.intensity, fall.area);
		while (flutters.length < target)
			flutters.push(
				spawnFlutter(
					random,
					width,
					randomBetween(0, height, random),
					driftOf()
				)
			);
		if (flutters.length > target) flutters = flutters.slice(0, target);
	}

	return {
		get flutters() {
			return flutters;
		},
		resize(nextWidth, nextHeight) {
			width = nextWidth;
			height = nextHeight;
			fitCount();
		},
		setConditions(next) {
			conditions = next;
			fitCount();
		},
		setLedges(ledges) {
			buckets = indexLedges(ledges);
		},
		step(seconds, time) {
			fitCount();
			const sky: Sky = {
				width,
				height,
				drift: driftOf(),
				isLeaf,
				buckets,
				random,
			};
			return advanceFlutters(
				flutters,
				sky,
				{ seconds, time },
				(ledge, x) => lying.landOn(ledge, x)
			);
		},
		lying: (ledge) => lying.stateOf(ledge).pieces,
		shed: (ledge, share, isVisible) =>
			slideOff(fall, random, {
				state: lying.stateOf(ledge),
				ledge,
				share,
				isVisible,
			}),
		fill: (ledge) => {
			lying.fill(ledge);
		},
		empty: (ledge) => {
			lying.empty(ledge);
		},
	};
}
