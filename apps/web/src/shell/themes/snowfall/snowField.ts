import { randomBetween } from "../../../lib/randomBetween.ts";

import {
	heightAt,
	load,
	redraw,
	settle,
	shed,
	type FallenSnow,
	type Pile,
} from "./pile.ts";

export type Conditions = { intensity: number; wind: number };

export type Ledge = {
	id: number;
	x: number;
	y: number;
	width: number;
	clipTop: number;
	clipBottom: number;
	pile: Pile;
};

export type Flake = {
	x: number;
	y: number;
	depth: number;
	radius: number;
	speed: number;
	phase: number;
	sway: number;
	passes: number;
};

export type Lump = {
	x: number;
	y: number;
	velocityX: number;
	velocityY: number;
	radius: number;
};

export type SnowField = {
	readonly flakes: readonly Flake[];
	readonly lumps: readonly Lump[];
	resize(width: number, height: number): void;
	setLedges(ledges: Ledge[]): void;
	setConditions(conditions: Conditions): void;
	step(seconds: number, time: number): void;
	drop(ledge: Ledge, fallen: FallenSnow[]): void;
};

type LedgeBuckets = Map<number, Ledge[]>;

const BUCKET_WIDTH = 16;
const FLAKE_AREA = 5200;
const MAX_FLAKES = 220;
const MAX_LUMPS = 200;
const MAX_PASSES = 6;
const PASS_CHANCE = 0.5;
const FLAKE_START_Y = -8;
const FLAKE_SIDE_MARGIN = 20;
const FLAKE_FLOOR_MARGIN = 8;
const LANDING_DEPTH = 0.35;
const BASE_RADIUS = 1;
const DEPTH_RADIUS = 2.1;
const BASE_SPEED = 22;
const DEPTH_SPEED = 42;
const MAX_PHASE = 6;
const MIN_SWAY = 0.5;
const MAX_SWAY = 1.4;
const SWAY_AMPLITUDE = 14;
const SETTLE_PER_RADIUS = 2;
const SHED_SHARE = 0.94;
const LUMP_GRAVITY = 520;
const LUMP_FLOOR_MARGIN = 10;
const LUMP_SPREAD = 40;
const MIN_LUMP_LIFT = 20;
const MAX_LUMP_LIFT = 110;
const MIN_LUMP_RADIUS = 1.2;
const MAX_LUMP_RADIUS = 3.2;

function bucketOf(x: number): number {
	return Math.floor(x / BUCKET_WIDTH);
}

function canSlide(pile: Pile): boolean {
	return Number.isFinite(pile.breaksAt);
}

function indexLedges(ledges: Ledge[]): LedgeBuckets {
	const buckets: LedgeBuckets = new Map();
	for (const ledge of ledges) {
		for (
			let key = bucketOf(ledge.x);
			key <= bucketOf(ledge.x + ledge.width);
			key++
		) {
			buckets.set(key, [...(buckets.get(key) ?? []), ledge]);
		}
	}
	for (const list of buckets.values())
		list.sort((upper, lower) => upper.y - lower.y);
	return buckets;
}

/** Brings a flake that left the window at one side back at the other. */
function wrapAcross(x: number, width: number): number {
	const span = width + 2 * FLAKE_SIDE_MARGIN;
	const along = (x + FLAKE_SIDE_MARGIN) % span;
	return ((along + span) % span) - FLAKE_SIDE_MARGIN;
}

function spawnFlake(
	random: () => number,
	width: number,
	y = FLAKE_START_Y
): Flake {
	const depth = random();
	let passes = 0;
	while (passes < MAX_PASSES && random() < PASS_CHANCE) passes += 1;
	return {
		x: randomBetween(-FLAKE_SIDE_MARGIN, width + FLAKE_SIDE_MARGIN, random),
		y,
		depth,
		radius: BASE_RADIUS + depth * DEPTH_RADIUS,
		speed: BASE_SPEED + depth * DEPTH_SPEED,
		phase: randomBetween(0, MAX_PHASE, random),
		sway: randomBetween(MIN_SWAY, MAX_SWAY, random),
		passes,
	};
}

/** The ledges whose snow surface a particle went through in this step, from
 *  top to bottom. */
function crossedLedges(
	particle: { x: number; y: number },
	previousY: number,
	buckets: LedgeBuckets
): Ledge[] {
	const below = buckets.get(bucketOf(particle.x)) ?? [];
	return below.filter((ledge) => {
		const offset = particle.x - ledge.x;
		if (
			offset < 0 ||
			offset > ledge.width ||
			ledge.y < ledge.clipTop ||
			ledge.y > ledge.clipBottom
		)
			return false;
		const surface = ledge.y - heightAt(ledge.pile, offset);
		return previousY <= surface && particle.y >= surface;
	});
}

/** The ledge the flake lands on, with its snow settled there. */
function catchFlake(
	flake: Flake,
	previousY: number,
	buckets: LedgeBuckets
): Ledge | undefined {
	const ledge = crossedLedges(flake, previousY, buckets).find(() => {
		if (flake.passes === 0) return true;
		flake.passes -= 1;
		return false;
	});
	if (ledge)
		settle(ledge.pile, flake.x - ledge.x, flake.radius * SETTLE_PER_RADIUS);
	return ledge;
}

/** Whether the lump landed on the ground: a ledge whose snow stays. */
function hasLanded(
	lump: Lump,
	previousY: number,
	buckets: LedgeBuckets
): boolean {
	const ground = crossedLedges(lump, previousY, buckets).find(
		(ledge) => !canSlide(ledge.pile)
	);
	if (ground)
		settle(ground.pile, lump.x - ground.x, lump.radius * SETTLE_PER_RADIUS);
	return ground !== undefined;
}

function advanceLumps(
	lumps: Lump[],
	seconds: number,
	floor: number,
	buckets: LedgeBuckets
): Lump[] {
	const alive: Lump[] = [];
	for (const lump of lumps) {
		const previousY = lump.y;
		lump.velocityY += LUMP_GRAVITY * seconds;
		lump.x += lump.velocityX * seconds;
		lump.y += lump.velocityY * seconds;
		if (hasLanded(lump, previousY, buckets)) continue;
		if (lump.y < floor + LUMP_FLOOR_MARGIN) alive.push(lump);
	}
	return alive;
}

export function createSnowField(random: () => number = Math.random): SnowField {
	let width = 0;
	let height = 0;
	let conditions: Conditions = { intensity: 1, wind: 0 };
	let flakes: Flake[] = [];
	let lumps: Lump[] = [];
	let buckets: LedgeBuckets = new Map();

	function fitFlakeCount(): void {
		const target = Math.min(
			MAX_FLAKES,
			Math.round((width * height * conditions.intensity) / FLAKE_AREA)
		);
		while (flakes.length < target)
			flakes.push(
				spawnFlake(random, width, randomBetween(0, height, random))
			);
		if (flakes.length > target) flakes = flakes.slice(0, target);
	}

	function drop(ledge: Ledge, fallen: FallenSnow[]): void {
		for (const piece of fallen) {
			lumps.push({
				x: ledge.x + piece.offset,
				y: ledge.y - piece.top + piece.height / 2,
				velocityX: randomBetween(-LUMP_SPREAD, LUMP_SPREAD, random),
				velocityY: -randomBetween(MIN_LUMP_LIFT, MAX_LUMP_LIFT, random),
				radius: randomBetween(MIN_LUMP_RADIUS, MAX_LUMP_RADIUS, random),
			});
		}
		if (lumps.length > MAX_LUMPS)
			lumps = lumps.slice(lumps.length - MAX_LUMPS);
	}

	function breakIfLoaded(ledge: Ledge): void {
		if (load(ledge.pile) < ledge.pile.breaksAt) return;
		drop(ledge, shed(ledge.pile, SHED_SHARE));
		redraw(ledge.pile, random);
	}

	function stepFlake(flake: Flake, seconds: number, time: number): boolean {
		const previousY = flake.y;
		flake.y += flake.speed * seconds;
		const drift =
			Math.sin(time * flake.sway + flake.phase) * SWAY_AMPLITUDE +
			conditions.wind;
		flake.x = wrapAcross(flake.x + drift * seconds, width);
		if (flake.y > height + FLAKE_FLOOR_MARGIN) return true;
		if (flake.depth <= LANDING_DEPTH) return false;
		const landed = catchFlake(flake, previousY, buckets);
		if (landed) breakIfLoaded(landed);
		return landed !== undefined;
	}

	return {
		get flakes() {
			return flakes;
		},
		get lumps() {
			return lumps;
		},
		resize(nextWidth, nextHeight) {
			width = nextWidth;
			height = nextHeight;
			fitFlakeCount();
		},
		setLedges(ledges) {
			buckets = indexLedges(ledges);
		},
		setConditions(next) {
			conditions = next;
			fitFlakeCount();
		},
		step(seconds, time) {
			fitFlakeCount();
			for (let index = 0; index < flakes.length; index++) {
				if (stepFlake(flakes[index], seconds, time)) {
					flakes[index] = spawnFlake(random, width);
				}
			}
			lumps = advanceLumps(lumps, seconds, height, buckets);
		},
		drop,
	};
}
