/* oxlint-disable no-magic-numbers -- lattice constants: alphas and the 2 and 4 spacing of the coarser sets */
import { landLattice } from "./landLattice.ts";

/** How many ever-coarser sets the land dots fall into (every dot, every 2nd, every 4th). */
export const LEVELS = 3;
/** The Europe map fades toward its own edge, in these steps (nearest 0 to 40 units, 40 to 80...). */
const EDGE_STEPS = [40, 80, 120, 160] as const;
/** How strong the dots are in each ring: outside the Europe map, then its edge rings, then its middle. */
export const RING_ALPHA = [0, 0.15, 0.35, 0.6, 0.8, 1] as const;
export const RINGS = RING_ALPHA.length;
const FIRST_DOT = 8;
/** The Europe map's own window on the lattice, in map units: Zurich sits at its middle. */
export const europeWindow = { width: 1601, height: 2000 } as const;

export type Dots = { x: Float32Array; y: Float32Array };

function levelOf(row: number, column: number) {
	if (row % 4 === 0 && column % 4 === 0) return 2;
	if (row % 2 === 0 && column % 2 === 0) return 1;
	return 0;
}

function ringOf(x: number, y: number) {
	const { width, height } = europeWindow;
	// The Europe map's first dot sits at 8, its last before the width and height.
	if (x < FIRST_DOT || y < FIRST_DOT || x >= width || y >= height) return 0;
	const edge = Math.min(x, width - x, y, height - y);
	const step = EDGE_STEPS.findIndex((limit) => edge < limit);
	return step === -1 ? RINGS - 1 : step + 1;
}

let decoded: Dots[][] | undefined;

/**
 * Every land dot of the world, on the same lattice as the Europe map, sorted
 * by how coarse a set it belongs to and by ring: `dots()[level][ring]`. A dot
 * of level 2 is also in the finer sets; here each dot sits in only its
 * coarsest one, so drawing level 0, then 1, then 2 never draws a dot twice.
 */
export function dots(): Dots[][] {
	if (decoded) return decoded;
	const { step, rowStep, left, top, columns, europeRow, runs } = landLattice;
	const xs: number[][][] = Array.from({ length: LEVELS }, () =>
		Array.from({ length: RINGS }, () => [])
	);
	const ys: number[][][] = Array.from({ length: LEVELS }, () =>
		Array.from({ length: RINGS }, () => [])
	);
	let index = 0;
	let isLand = false;
	for (const run of runs.split(",")) {
		const length = Number.parseInt(run, 36);
		if (isLand) {
			for (let at = index; at < index + length; at++) {
				const row = Math.floor(at / columns);
				const column = at % columns;
				const stagger = (row - europeRow) % 2 === 0 ? 0 : step / 2;
				// Rounded like the Europe map's own dots, so both draw the same pixels.
				const x = Math.round(left + column * step + stagger);
				const y = Math.round(top + row * rowStep);
				const level = levelOf(row, column);
				const ring = ringOf(x, y);
				xs[level][ring].push(x);
				ys[level][ring].push(y);
			}
		}
		index += length;
		isLand = !isLand;
	}
	decoded = xs.map((rings, level) =>
		rings.map((list, ring) => ({
			x: Float32Array.from(list),
			y: Float32Array.from(ys[level][ring]),
		}))
	);
	return decoded;
}
