import { dots, LEVELS, RING_ALPHA, RINGS } from "./lattice.ts";

const DOT_ALPHA = 0.45;
/** A dot is 3 map units across its radius, within these limits in pixels. */
const DOT_RADIUS = 3;
const SMALLEST_DOT = 0.9;
const LARGEST_DOT = 2.2;
/** The lattice's own step, in map units, and the pixel spacing at which a set of dots has faded out or in. */
const LATTICE_STEP = 15;
const GONE_AT = 3;
const FULL_AT = 6;
/** Each dot is stored as its x, its y and its group (level and ring together). */
export const DOT_FIELDS = 3;

/** How visible a set of dots is, from how far apart they are on screen: the coarsest set never goes. */
function levelAlpha(level: number, scale: number) {
	if (level === LEVELS - 1) return 1;
	const gap = LATTICE_STEP * 2 ** level * scale;
	return Math.min(1, Math.max(0, (gap - GONE_AT) / (FULL_AT - GONE_AT)));
}

/** How wide a dot's radius is in pixels when one map unit is `scale` pixels. */
export function dotRadius(scale: number) {
	return Math.min(LARGEST_DOT, Math.max(SMALLEST_DOT, DOT_RADIUS * scale));
}

/** The group a dot belongs to: its level and its ring as one index. */
export function groupOf(level: number, ring: number) {
	return level * RINGS + ring;
}

/**
 * How strong each group of dots is at this zoom (`scale`), with the dots
 * beyond the Europe map `reveal` (0 to 1) of the way in.
 */
export function landAlphas(scale: number, reveal: number) {
	const alphas = new Float32Array(LEVELS * RINGS);
	for (let level = 0; level < LEVELS; level++) {
		const fade = levelAlpha(level, scale);
		for (let ring = 0; ring < RINGS; ring++) {
			const strength = RING_ALPHA[ring] + (1 - RING_ALPHA[ring]) * reveal;
			alphas[groupOf(level, ring)] = DOT_ALPHA * fade * strength;
		}
	}
	return alphas;
}

let packed: Float32Array | undefined;

/** Every land dot as x, y and group, ready to hand to the GPU once. */
export function landDots() {
	if (packed) return packed;
	const all = dots();
	const total = all.flat().reduce((sum, set) => sum + set.x.length, 0);
	const out = new Float32Array(total * DOT_FIELDS);
	let at = 0;
	for (let level = 0; level < LEVELS; level++)
		for (let ring = 0; ring < RINGS; ring++) {
			const { x, y } = all[level][ring];
			for (let index = 0; index < x.length; index++) {
				out[at] = x[index];
				out[at + 1] = y[index];
				out[at + 2] = groupOf(level, ring);
				at += DOT_FIELDS;
			}
		}
	packed = out;
	return out;
}
