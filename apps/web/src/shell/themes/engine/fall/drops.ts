import { randomBetween } from "../../../../lib/randomBetween.ts";
import type { Conditions, Spark } from "../look.ts";

import {
	countFor,
	crossedLedges,
	FALL_AREA,
	flatTop,
	indexLedges,
	LANDING_DEPTH,
	type Ledge,
	type LedgeBuckets,
	spawnX,
} from "./landing.ts";

/** A drop of rain: it splashes where it lands and leaves nothing behind. */
export type Drop = {
	x: number;
	y: number;
	depth: number;
};

export type DropField = {
	readonly drops: readonly Drop[];
	resize(width: number, height: number): void;
	setLedges(ledges: Ledge[]): void;
	setConditions(conditions: Conditions): void;
	/** Calls `onLand` with the point and the height of the surface a drop hits. */
	step(
		seconds: number,
		onLand: (landing: Pick<Spark, "x" | "y">) => void
	): void;
};

/** The drift rain has before any wind: it always slants left. */
export const RAIN_DRIFT = -50;
/** A drop that hits a surface may still fall on past it. Without this it
 *  would stay dry under every card. */
const PASS_CHANCE = 0.5;
const DROP_START_Y = -12;
const DROP_FLOOR_MARGIN = 14;
const DROP_SIDE_MARGIN = 60;
const DROP_BASE_SPEED = 480;
const DROP_DEPTH_SPEED = 320;

function spawnDrop(
	random: () => number,
	width: number,
	drift: number,
	y: number
): Drop {
	return {
		x: spawnX(random, width, drift),
		y,
		depth: random(),
	};
}

/** Rain: drops fall slanted, and each one that lands calls `onLand`. */
export function createDropField(random: () => number = Math.random): DropField {
	let width = 0;
	let height = 0;
	let conditions: Conditions = { intensity: 1, wind: 0 };
	let drops: Drop[] = [];
	let buckets: LedgeBuckets = new Map();

	function fitDropCount(): void {
		const target = countFor(width, height, conditions.intensity, FALL_AREA);
		while (drops.length < target)
			drops.push(
				spawnDrop(
					random,
					width,
					RAIN_DRIFT + conditions.wind,
					randomBetween(0, height, random)
				)
			);
		if (drops.length > target) drops = drops.slice(0, target);
	}

	return {
		get drops() {
			return drops;
		},
		resize(nextWidth, nextHeight) {
			width = nextWidth;
			height = nextHeight;
			fitDropCount();
		},
		setLedges(ledges) {
			buckets = indexLedges(ledges);
		},
		setConditions(next) {
			conditions = next;
			fitDropCount();
		},
		step(seconds, onLand) {
			fitDropCount();
			const drift = RAIN_DRIFT + conditions.wind;
			for (let index = 0; index < drops.length; index++) {
				const drop = drops[index];
				const previousY = drop.y;
				drop.y +=
					(DROP_BASE_SPEED + drop.depth * DROP_DEPTH_SPEED) * seconds;
				drop.x += drift * seconds;
				let isDone =
					drop.y > height + DROP_FLOOR_MARGIN ||
					drop.x > width + DROP_SIDE_MARGIN;
				if (!isDone && drop.depth > LANDING_DEPTH) {
					const ledge = crossedLedges(
						drop,
						previousY,
						buckets,
						flatTop
					).at(0);
					if (ledge) {
						onLand({ x: drop.x, y: ledge.y });
						isDone = random() >= PASS_CHANCE;
					}
				}
				if (isDone)
					drops[index] = spawnDrop(
						random,
						width,
						drift,
						DROP_START_Y
					);
			}
		},
	};
}
