import { randomBetween } from "../../../../lib/randomBetween.ts";

import { heightAt, type Pile } from "./pile.ts";

/** A surface that things land on, in the window's coordinates. */
export type Ledge = {
	id: number;
	x: number;
	y: number;
	width: number;
	clipTop: number;
	clipBottom: number;
	pile: Pile;
	/** Whether the rule that found it is for cards. */
	isCard?: boolean;
};

export type LedgeBuckets = Map<number, Ledge[]>;

/** Falling things per square pixel of window, at full intensity. */
export const FALL_AREA = 5200;
const MAX_FALLING = 220;
const BUCKET_WIDTH = 16;
/** Only a particle this deep in front lands on a surface. */
export const LANDING_DEPTH = 0.35;
/** Things start this far past each side of the window. */
export const SIDE_MARGIN = 20;
/** A drift this strong sends a thing in from the side it comes from. */
const SIDE_DRIFT = 40;
/** How far past the window a thing may start when a drift sends it in. */
const LEFT_SPAN = 0.6;
const RIGHT_SPAN = 1.3;

export const GROUND_ID = 0;

function bucketOf(x: number): number {
	return Math.floor(x / BUCKET_WIDTH);
}

export function indexLedges(ledges: Ledge[]): LedgeBuckets {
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

/** Where a thing starts across the window: a strong drift sends it in from
 *  the side it comes from. */
export function spawnX(
	random: () => number,
	width: number,
	drift: number
): number {
	if (drift > SIDE_DRIFT)
		return randomBetween(-width * LEFT_SPAN, width, random);
	if (drift < -SIDE_DRIFT)
		return randomBetween(0, width * RIGHT_SPAN, random);
	return randomBetween(-SIDE_MARGIN, width + SIDE_MARGIN, random);
}

/** How many falling things the window holds: one per `area` square pixels,
 *  scaled by the intensity, under the cap. */
export function countFor(
	width: number,
	height: number,
	intensity: number,
	area: number
): number {
	return Math.min(
		MAX_FALLING,
		Math.round((width * height * intensity) / area)
	);
}

/** Whether a surface's top is within the window's clip, so its things show. */
export function isInSight(ledge: Ledge): boolean {
	return ledge.y >= ledge.clipTop && ledge.y <= ledge.clipBottom;
}

/** The height of a surface under a point: a pile's top, or the ledge's edge. */
type SurfaceAt = (ledge: Ledge, offset: number) => number;

function pileTop(ledge: Ledge, offset: number): number {
	return ledge.y - heightAt(ledge.pile, offset);
}

export function flatTop(ledge: Ledge): number {
	return ledge.y;
}

/** The ledges whose surface a particle went through in this step, from top to
 *  bottom. */
export function crossedLedges(
	particle: { x: number; y: number },
	previousY: number,
	buckets: LedgeBuckets,
	surfaceAt: SurfaceAt = pileTop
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
		const surface = surfaceAt(ledge, offset);
		return previousY <= surface && particle.y >= surface;
	});
}
