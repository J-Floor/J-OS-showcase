import { FULL_TURN } from "../../../../lib/fullTurn.ts";

import type { Drop } from "./drops.ts";
import type { Ledge } from "./landing.ts";
import type { Flutter } from "./litter.ts";
import type { Piece } from "./litter.ts";
import { COLUMN_WIDTH } from "./pile.ts";
import type { Flake, Lump } from "./snow.ts";

/** What a surface's pile is drawn with, in the theme on show. */
export type PileStyle = { shade: string; outline: string | undefined };

const SNOW = "#fff";
const OUTLINE_WIDTH = 1.6;
const MIN_DRAWN_HEIGHT = 0.4;
const BASE_ALPHA = 0.45;
const DEPTH_ALPHA = 0.5;
const PILE_BASE = 1.5;
const PILE_SINK = 1;
const GRADIENT_DEPTH = 2;
const SMOOTHING_WEIGHT = 4;
const PAPER_WIDTH = 6;
const PAPER_HEIGHT = 4;
const LEAF_SPAN = 6;
const LEAF_BULGE = 5;
const LITTER_LIFT = 1.5;
const FLUTTER_SCALE_BASE = 0.7;
const FLUTTER_SCALE_DEPTH = 0.5;
const DROP_FADE_ALPHA = 0.25;
const DROP_DEPTH_ALPHA = 0.45;
const DROP_STREAK = 9;
const DROP_STREAK_DEPTH = 12;
const DROP_STREAK_SHARE = 0.028;
const DROP_WIDTH = 0.8;

/** The bounds of the window, and whether the theme on show is the light one. */
export type Frame = {
	context: CanvasRenderingContext2D;
	width: number;
	height: number;
	isLight: boolean;
};

function dot(
	context: CanvasRenderingContext2D,
	{ x, y, radius }: { x: number; y: number; radius: number }
): void {
	context.beginPath();
	context.arc(x, y, radius, 0, FULL_TURN);
	context.fill();
}

/** A bit of paper, or a leaf, turned by `angle` and scaled by `scale`. */
type Paper = {
	x: number;
	y: number;
	angle: number;
	scale: number;
	colour: string;
	isLeaf: boolean;
};

export function paper(
	context: CanvasRenderingContext2D,
	{ x, y, angle, scale, colour, isLeaf }: Paper
): void {
	context.save();
	context.translate(x, y);
	context.rotate(angle);
	context.fillStyle = colour;
	if (isLeaf) {
		const span = LEAF_SPAN * scale;
		const bulge = LEAF_BULGE * scale;
		context.beginPath();
		context.moveTo(-span, 0);
		context.quadraticCurveTo(0, -bulge, span, 0);
		context.quadraticCurveTo(0, bulge, -span, 0);
		context.fill();
	} else {
		context.fillRect(
			(-PAPER_WIDTH / 2) * scale,
			(-PAPER_HEIGHT / 2) * scale,
			PAPER_WIDTH * scale,
			PAPER_HEIGHT * scale
		);
	}
	context.restore();
}

/** Flakes, each one fainter the further off it is, then the lumps. */
export function drawFlakes(
	context: CanvasRenderingContext2D,
	flakes: readonly Flake[],
	lumps: readonly Lump[],
	colour: string
): void {
	context.fillStyle = colour;
	for (const flake of flakes) {
		context.globalAlpha = BASE_ALPHA + flake.depth * DEPTH_ALPHA;
		dot(context, flake);
	}
	context.globalAlpha = 1;
	for (const lump of lumps) dot(context, lump);
}

/** Rain: a streak for each drop, slanted by the drift it has. */
export function drawDrops(
	context: CanvasRenderingContext2D,
	drops: readonly Drop[],
	drift: number,
	colour: string
): void {
	context.strokeStyle = colour;
	for (const drop of drops) {
		context.globalAlpha = DROP_FADE_ALPHA + drop.depth * DROP_DEPTH_ALPHA;
		context.lineWidth = DROP_WIDTH + drop.depth;
		context.beginPath();
		context.moveTo(drop.x, drop.y);
		context.lineTo(
			drop.x - drift * DROP_STREAK_SHARE,
			drop.y - (DROP_STREAK + drop.depth * DROP_STREAK_DEPTH)
		);
		context.stroke();
	}
	context.globalAlpha = 1;
}

/** Litter that is still in the air. */
export function drawFlutters(
	context: CanvasRenderingContext2D,
	flutters: readonly Flutter[],
	colours: readonly string[],
	isLeaf: boolean
): void {
	context.globalAlpha = 0.95;
	for (const flutter of flutters) {
		paper(context, {
			x: flutter.x,
			y: flutter.y,
			angle: flutter.angle,
			scale: FLUTTER_SCALE_BASE + flutter.depth * FLUTTER_SCALE_DEPTH,
			colour: colours[flutter.colour % colours.length],
			isLeaf,
		});
	}
	context.globalAlpha = 1;
}

/** What lies on a surface: its pieces, their colours, and the shape. */
type Lying = {
	pieces: readonly Piece[];
	colours: readonly string[];
	isLeaf: boolean;
};

/** Litter that lies on a surface, drawn inside the surface's window clip. */
export function drawLying(
	context: CanvasRenderingContext2D,
	ledge: Ledge,
	frame: Frame,
	{ pieces, colours, isLeaf }: Lying
): void {
	if (pieces.length === 0) return;
	clipTo(context, ledge, frame.width);
	for (const piece of pieces) {
		paper(context, {
			x: ledge.x + piece.x,
			y: ledge.y - LITTER_LIFT - piece.height,
			angle: piece.angle,
			scale: 1,
			colour: colours[piece.colour % colours.length],
			isLeaf,
		});
	}
	context.restore();
}

function clipTo(
	context: CanvasRenderingContext2D,
	ledge: Ledge,
	width: number
): void {
	context.save();
	context.beginPath();
	context.rect(0, ledge.clipTop, width, ledge.clipBottom - ledge.clipTop);
	context.clip();
}

function tallest(heights: Float32Array): number {
	let most = 0;
	for (const height of heights) most = Math.max(most, height);
	return most;
}

/** A pile of snow on a surface, its top shaded from white down to `style`. */
export function drawPile(
	context: CanvasRenderingContext2D,
	ledge: Ledge,
	frame: Frame,
	style: PileStyle
): void {
	const { heights } = ledge.pile;
	const most = tallest(heights);
	if (most <= MIN_DRAWN_HEIGHT) return;
	clipTo(context, ledge, frame.width);
	const gradient = context.createLinearGradient(
		0,
		ledge.y - most,
		0,
		ledge.y + GRADIENT_DEPTH
	);
	gradient.addColorStop(0, SNOW);
	gradient.addColorStop(1, style.shade);
	context.fillStyle = gradient;
	context.beginPath();
	context.moveTo(ledge.x, ledge.y + PILE_BASE);
	const last = heights.length - 1;
	for (let column = 0; column <= last; column++) {
		const smoothed =
			(heights[Math.max(0, column - 1)] +
				heights[column] * 2 +
				heights[Math.min(last, column + 1)]) /
			SMOOTHING_WEIGHT;
		context.lineTo(
			ledge.x + Math.min(ledge.width, column * COLUMN_WIDTH),
			ledge.y + PILE_SINK - smoothed
		);
	}
	context.lineTo(ledge.x + ledge.width, ledge.y + PILE_BASE);
	if (style.outline !== undefined) {
		context.strokeStyle = style.outline;
		context.lineWidth = OUTLINE_WIDTH;
		context.stroke();
	}
	context.closePath();
	context.fill();
	context.restore();
}
