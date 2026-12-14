/* oxlint-disable no-magic-numbers -- procedural art: every literal is a visual tuning value (counts, sizes, speeds, colours), named by the field or the formula it sits in */
/** The Christmas layouts: warm, cosy, slow. Canvas draws are pure functions of the loop phase (integer multiples only), so every loop is seamless. */
import { CANVAS_HEIGHT, CANVAS_WIDTH, hash, TAU } from "./canvas.ts";
import { createRoot, div, paintOn, repeat, type Scene } from "./scene.ts";

export const FIREPLACE_PERIOD_MS = 12_000;
export const SNOWY_PERIOD_MS = 30_000;
export const LIGHTS_PERIOD_MS = 30_000;
export const BONFIRE_PERIOD_MS = 24_000;
/** Each count matches the `:nth-child` rules in christmas.css that give every element its own look. */
const FLAME_COUNT = 7;
const SWAG_COUNT = 4;
const BULB_COUNT = 4;
const AURORA_COUNT = 3;
const LOG_COUNT = 2;

type SnowLayer = {
	count: number;
	/** Whole screens fallen per loop. */
	loops: number;
	size: number;
	alpha: number;
	seed: number;
};

function drawSnow(
	brush: CanvasRenderingContext2D,
	phase: number,
	layers: readonly SnowLayer[]
): void {
	for (const layer of layers) {
		brush.fillStyle = `rgba(255, 255, 255, ${layer.alpha})`;
		for (let index = 0; index < layer.count; index += 1) {
			const seed = layer.seed + index;
			const fall = (phase * layer.loops + hash(seed)) % 1;
			const y = fall * (CANVAS_HEIGHT + 8) - 4;
			const sway = Math.sin(
				TAU * (phase * (layer.loops + 1) + hash(seed + 9))
			);
			const x = hash(seed + 50) * CANVAS_WIDTH + sway * 6;
			brush.beginPath();
			brush.arc(x, y, layer.size, 0, TAU);
			brush.fill();
		}
	}
}

function drawStars(
	brush: CanvasRenderingContext2D,
	phase: number,
	count: number,
	seed: number
): void {
	for (let index = 0; index < count; index += 1) {
		const star = seed + index;
		const speed = 3 + Math.floor(hash(star + 3) * 7);
		const twinkle =
			0.55 + 0.45 * Math.sin(TAU * (phase * speed + hash(star + 5)));
		brush.fillStyle = `rgba(255, 244, 214, ${0.6 * twinkle})`;
		brush.fillRect(
			hash(star) * CANVAS_WIDTH,
			hash(star + 1) * CANVAS_HEIGHT * 0.7,
			1.4,
			1.4
		);
	}
}

type EmberSpec = {
	count: number;
	x: number;
	spread: number;
	baseY: number;
	rise: number;
	seed: number;
};

function drawEmbers(
	brush: CanvasRenderingContext2D,
	phase: number,
	spec: EmberSpec
): void {
	for (let index = 0; index < spec.count; index += 1) {
		const seed = spec.seed + index;
		const loops = 1 + Math.floor(hash(seed + 100) * 2);
		const life = (phase * loops + hash(seed + 7)) % 1;
		const sway =
			Math.sin(TAU * (phase * (loops + 1) + hash(seed + 3))) * 8 * life;
		const x = spec.x + (hash(seed) - 0.5) * spec.spread + sway;
		const y = spec.baseY - life * spec.rise;
		const green = Math.floor(140 + hash(seed + 11) * 90);
		brush.fillStyle = `rgba(255, ${green}, 40, ${(1 - life) * 0.9})`;
		brush.beginPath();
		brush.arc(x, y, 0.8 + hash(seed + 13) * 1.1, 0, TAU);
		brush.fill();
	}
}

const SNOW_LAYERS: readonly SnowLayer[] = [
	{ count: 46, loops: 1, size: 0.8, alpha: 0.5, seed: 200 },
	{ count: 32, loops: 2, size: 1.4, alpha: 0.7, seed: 300 },
	{ count: 20, loops: 3, size: 2.2, alpha: 0.9, seed: 400 },
];

const LIGHT_SNOW: readonly SnowLayer[] = [
	{ count: 30, loops: 1, size: 1.2, alpha: 0.6, seed: 600 },
];

/** The flame tongues, shared by Fireplace and Bonfire; their own container keeps the `:nth-child` numbering at 1. */
function flames(): HTMLElement {
	const container = div("tv-flames");
	repeat(container, "tv-flame", FLAME_COUNT);
	return container;
}

const fireplace: Scene = {
	name: "Fireplace",
	mount(parent, context) {
		const root = createRoot(parent, "fireplace");
		root.append(
			div("tv-fire-wall"),
			div("tv-fire-mantle"),
			flames(),
			div("tv-fire-hearth")
		);
		return paintOn(
			root,
			FIREPLACE_PERIOD_MS,
			(brush, phase) => {
				drawEmbers(brush, phase, {
					count: 46,
					x: CANVAS_WIDTH / 2,
					spread: 120,
					baseY: CANVAS_HEIGHT * 0.8,
					rise: CANVAS_HEIGHT * 0.62,
					seed: 1,
				});
			},
			context
		);
	},
};

const snowyNight: Scene = {
	name: "Snowy night",
	mount(parent, context) {
		const root = createRoot(parent, "snow");
		root.append(
			div("tv-snow-sky"),
			div("tv-snow-moon"),
			div("tv-snow-ground")
		);
		return paintOn(
			root,
			SNOWY_PERIOD_MS,
			(brush, phase) => {
				drawStars(brush, phase, 40, 500);
				drawSnow(brush, phase, SNOW_LAYERS);
			},
			context
		);
	},
};

function lightString(position: "top" | "bottom"): HTMLElement {
	const string = div(`tv-lights-string tv-lights-${position}`);
	for (let swag = 0; swag < SWAG_COUNT; swag += 1) {
		const group = div("tv-swag");
		repeat(group, "tv-bulb", BULB_COUNT);
		string.append(group);
	}
	return string;
}

const fairyLights: Scene = {
	name: "Fairy lights",
	mount(parent, context) {
		const root = createRoot(parent, "lights");
		root.append(
			div("tv-lights-bg"),
			lightString("top"),
			lightString("bottom")
		);
		return paintOn(
			root,
			LIGHTS_PERIOD_MS,
			(brush, phase) => {
				drawSnow(brush, phase, LIGHT_SNOW);
			},
			context
		);
	},
};

const bonfire: Scene = {
	name: "Bonfire",
	mount(parent, context) {
		const root = createRoot(parent, "bonfire");
		const auroras = div("tv-auroras");
		repeat(auroras, "tv-aurora", AURORA_COUNT);
		const logs = div("tv-logs");
		repeat(logs, "tv-log", LOG_COUNT);
		root.append(
			div("tv-bonfire-sky"),
			auroras,
			div("tv-bonfire-glow"),
			flames(),
			logs
		);
		return paintOn(
			root,
			BONFIRE_PERIOD_MS,
			(brush, phase) => {
				drawStars(brush, phase, 50, 700);
				drawEmbers(brush, phase, {
					count: 36,
					x: CANVAS_WIDTH / 2,
					spread: 40,
					baseY: CANVAS_HEIGHT * 0.88,
					rise: CANVAS_HEIGHT * 0.55,
					seed: 800,
				});
			},
			context
		);
	},
};

export const christmasScenes: readonly Scene[] = [
	fireplace,
	snowyNight,
	fairyLights,
	bonfire,
];
