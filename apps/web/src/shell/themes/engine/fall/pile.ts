import { randomBetween } from "../../../../lib/randomBetween.ts";

export type Pile = {
	heights: Float32Array;
	cap: number;
	growth: number;
	breaksAt: number;
	uneven: boolean;
};

export type FallenSnow = { offset: number; top: number; height: number };

export const COLUMN_WIDTH = 4;

const MIN_COLUMNS = 2;
const EDGE_OFFSET = 0.4;
const EDGE_STEP = 2.2;
const VARIATION_BASE = 0.8;
const VARIATION_SWING = 0.2;
const VARIATION_FREQUENCY = 0.35;
const SETTLE_REACH = 5;
const SETTLE_FALLOFF = 6;
const MIN_ROOM = 0.15;
const MIN_GROWTH = 0.7;
const MAX_GROWTH = 1.3;
const MIN_BREAKS_AT = 0.55;
const MAX_BREAKS_AT = 0.9;
const LUMP_MIN_HEIGHT = 0.5;
const LUMP_EVERY = 2;

function columnCount(width: number): number {
	return Math.max(MIN_COLUMNS, Math.floor(width / COLUMN_WIDTH) + 1);
}

function clampColumn(pile: Pile, column: number): number {
	return Math.max(0, Math.min(pile.heights.length - 1, column));
}

function ceilingAt(pile: Pile, column: number): number {
	const last = pile.heights.length - 1;
	const edge = (Math.min(column, last - column) + EDGE_OFFSET) * EDGE_STEP;
	const ceiling = Math.min(pile.cap, edge);
	if (!pile.uneven) return ceiling;
	const variation =
		VARIATION_BASE +
		VARIATION_SWING * Math.sin(column * VARIATION_FREQUENCY + pile.cap);
	return ceiling * variation;
}

export function createPile(
	width: number,
	cap: number,
	options: { slides?: boolean; random?: () => number } = {}
): Pile {
	const random = options.random ?? Math.random;
	const doesSlide = options.slides ?? true;
	return {
		heights: new Float32Array(columnCount(width)),
		cap,
		growth: randomBetween(MIN_GROWTH, MAX_GROWTH, random),
		breaksAt: doesSlide
			? randomBetween(MIN_BREAKS_AT, MAX_BREAKS_AT, random)
			: Infinity,
		uneven: doesSlide,
	};
}

/** Starts or stops a pile sliding. It keeps its snow. */
export function setSliding(
	pile: Pile,
	doesSlide: boolean,
	random: () => number = Math.random
): void {
	if (Number.isFinite(pile.breaksAt) === doesSlide) return;
	pile.breaksAt = doesSlide
		? randomBetween(MIN_BREAKS_AT, MAX_BREAKS_AT, random)
		: Infinity;
	pile.uneven = doesSlide;
}

export function redraw(pile: Pile, random: () => number): void {
	pile.growth = randomBetween(MIN_GROWTH, MAX_GROWTH, random);
	pile.breaksAt = randomBetween(MIN_BREAKS_AT, MAX_BREAKS_AT, random);
}

export function load(pile: Pile): number {
	let held = 0;
	let capacity = 0;
	for (let column = 0; column < pile.heights.length; column++) {
		held += pile.heights[column];
		capacity += ceilingAt(pile, column);
	}
	return capacity > 0 ? Math.min(1, held / capacity) : 0;
}

export function resizePile(pile: Pile, width: number): Pile {
	const count = columnCount(width);
	const resized: Pile = {
		heights: new Float32Array(count),
		cap: pile.cap,
		growth: pile.growth,
		breaksAt: pile.breaksAt,
		uneven: pile.uneven,
	};
	const ratio = count > 1 ? (pile.heights.length - 1) / (count - 1) : 0;
	function fillAt(column: number): number {
		return pile.heights[column] / ceilingAt(pile, column);
	}
	for (let column = 0; column < count; column++) {
		const position = column * ratio;
		const before = Math.floor(position);
		const after = Math.min(pile.heights.length - 1, before + 1);
		const fraction = position - before;
		const share = Math.min(
			1,
			fillAt(before) * (1 - fraction) + fillAt(after) * fraction
		);
		resized.heights[column] = share * ceilingAt(resized, column);
	}
	return resized;
}

export function settle(pile: Pile, offset: number, amount: number): void {
	const centre = clampColumn(pile, Math.round(offset / COLUMN_WIDTH));
	const last = pile.heights.length - 1;
	for (let step = -SETTLE_REACH; step <= SETTLE_REACH; step++) {
		const column = centre + step;
		if (column < 0 || column > last) continue;
		const ceiling = ceilingAt(pile, column);
		const weight = 1 - Math.abs(step) / SETTLE_FALLOFF;
		const room = Math.max(MIN_ROOM, 1 - pile.heights[column] / ceiling);
		pile.heights[column] = Math.min(
			ceiling,
			pile.heights[column] + amount * pile.growth * weight * room
		);
	}
}

export function fill(pile: Pile): void {
	for (let column = 0; column < pile.heights.length; column++) {
		pile.heights[column] = ceilingAt(pile, column);
	}
}

export function shed(pile: Pile, share: number): FallenSnow[] {
	const fallen: FallenSnow[] = [];
	for (let column = 0; column < pile.heights.length; column++) {
		const top = pile.heights[column];
		const lost = top * share;
		pile.heights[column] = top - lost;
		if (column % LUMP_EVERY === 0 && lost > LUMP_MIN_HEIGHT) {
			fallen.push({ offset: column * COLUMN_WIDTH, top, height: lost });
		}
	}
	return fallen;
}

export function heightAt(pile: Pile, offset: number): number {
	return pile.heights[clampColumn(pile, Math.floor(offset / COLUMN_WIDTH))];
}
