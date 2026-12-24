import { COLUMN_WIDTH } from "./pile.ts";
import type { Flake, Ledge, Lump } from "./snowField.ts";

/** The snow's outline and shade, in each theme. Snow itself is white. */
export type SnowColours = {
	light: { shade: string; outline: string };
	dark: { shade: string };
};

type Scene = {
	colours: SnowColours;
	width: number;
	height: number;
	isLight: boolean;
	ledges: readonly Ledge[];
	flakes: readonly Flake[];
	lumps: readonly Lump[];
};

const SNOW = "#fff";
const OUTLINE_WIDTH = 1.6;
const MIN_DRAWN_HEIGHT = 0.4;
const BASE_ALPHA = 0.45;
const DEPTH_ALPHA = 0.5;
const PILE_BASE = 1.5;
const PILE_SINK = 1;
const GRADIENT_DEPTH = 2;
const FULL_TURN = 7;
const SMOOTHING_WEIGHT = 4;

function dot(
	context: CanvasRenderingContext2D,
	{ x, y, radius }: { x: number; y: number; radius: number }
): void {
	context.beginPath();
	context.arc(x, y, radius, 0, FULL_TURN);
	context.fill();
}

function tallest(heights: Float32Array): number {
	let most = 0;
	for (const height of heights) most = Math.max(most, height);
	return most;
}

function drawPile(
	context: CanvasRenderingContext2D,
	ledge: Ledge,
	{ width, isLight, colours }: Scene
): void {
	const { heights } = ledge.pile;
	const most = tallest(heights);
	if (most <= MIN_DRAWN_HEIGHT) return;
	context.save();
	context.beginPath();
	context.rect(0, ledge.clipTop, width, ledge.clipBottom - ledge.clipTop);
	context.clip();
	const gradient = context.createLinearGradient(
		0,
		ledge.y - most,
		0,
		ledge.y + GRADIENT_DEPTH
	);
	gradient.addColorStop(0, SNOW);
	gradient.addColorStop(1, (isLight ? colours.light : colours.dark).shade);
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
	if (isLight) {
		context.strokeStyle = colours.light.outline;
		context.lineWidth = OUTLINE_WIDTH;
		context.stroke();
	}
	context.closePath();
	context.fill();
	context.restore();
}

export function drawSnow(
	context: CanvasRenderingContext2D,
	scene: Scene
): void {
	context.clearRect(0, 0, scene.width, scene.height);
	context.fillStyle = SNOW;
	for (const flake of scene.flakes) {
		context.globalAlpha = BASE_ALPHA + flake.depth * DEPTH_ALPHA;
		dot(context, flake);
	}
	context.globalAlpha = 1;
	for (const lump of scene.lumps) dot(context, lump);
	for (const ledge of scene.ledges) drawPile(context, ledge, scene);
}
