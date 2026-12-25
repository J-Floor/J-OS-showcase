import { FULL_TURN } from "../../../../lib/fullTurn.ts";
import type { Spark } from "../look.ts";

import { paper } from "./draw.ts";

export const MAX_SPARKS = 200;
/** A spark starts with this much to show, unless the thrower says otherwise. */
const DEFAULT_OPACITY = 1.2;
const OFF_FLOOR_MARGIN = 10;
/** A trail reaches back this share of the spark's speed. */
const TRAIL_SHARE = 0.045;

/** A bit of paper or a leaf, turning at `spin` as it goes. */
type PaperSpark = { shape: "paper" | "leaf"; spin: number };

/** A spark to throw. `opacity` is what it starts with. */
export type Thrown = Spark & { opacity?: number; paper?: PaperSpark };

type Live = Spark & { opacity: number; paper?: PaperSpark };

export type Sparks = {
	readonly count: number;
	/** Keeps the newest sparks, up to the cap. */
	throw(sparks: readonly Thrown[]): void;
	/** Moves each spark, and drops those that fade or leave the bottom. */
	step(seconds: number, floor: number): void;
	draw(context: CanvasRenderingContext2D): void;
	clear(): void;
};

/** Loose bits on the shared canvas: they move by gravity and drag, fade, and
 *  are gone. */
export function createSparks(): Sparks {
	let live: Live[] = [];

	return {
		get count() {
			return live.length;
		},
		throw(sparks) {
			for (const spark of sparks) {
				live.push({
					...spark,
					opacity: spark.opacity ?? DEFAULT_OPACITY,
				});
			}
			if (live.length > MAX_SPARKS)
				live = live.slice(live.length - MAX_SPARKS);
		},
		step(seconds, floor) {
			for (const spark of live) {
				if (spark.drag) {
					const keep = 1 - spark.drag * seconds;
					spark.velocityX *= keep;
					spark.velocityY *= keep;
				}
				spark.velocityY += spark.gravity * seconds;
				spark.x += spark.velocityX * seconds;
				spark.y += spark.velocityY * seconds;
				spark.opacity -= spark.fade * seconds;
			}
			live = live.filter(
				(spark) =>
					spark.opacity > 0 && spark.y < floor + OFF_FLOOR_MARGIN
			);
		},
		draw(context) {
			for (const spark of live) {
				context.globalAlpha = Math.max(0, Math.min(1, spark.opacity));
				if (spark.paper) {
					paper(context, {
						x: spark.x,
						y: spark.y,
						angle: spark.opacity * spark.paper.spin,
						scale: 1,
						colour: spark.colour,
						isLeaf: spark.paper.shape === "leaf",
					});
				} else if (spark.hasTrail) {
					context.strokeStyle = spark.colour;
					context.lineWidth = spark.radius;
					context.lineCap = "round";
					context.beginPath();
					context.moveTo(
						spark.x - spark.velocityX * TRAIL_SHARE,
						spark.y - spark.velocityY * TRAIL_SHARE
					);
					context.lineTo(spark.x, spark.y);
					context.stroke();
				} else {
					context.fillStyle = spark.colour;
					context.beginPath();
					context.arc(spark.x, spark.y, spark.radius, 0, FULL_TURN);
					context.fill();
				}
			}
			context.globalAlpha = 1;
		},
		clear() {
			live = [];
		},
	};
}
