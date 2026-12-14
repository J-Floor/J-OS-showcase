/** The Party layouts: black, neon, electronic. Only the sound waves need a canvas; the rest is CSS animation. */
import { CANVAS_HEIGHT, CANVAS_WIDTH, TAU } from "./canvas.ts";
import {
	createRoot,
	div,
	NO_HANDLE,
	paintOn,
	repeat,
	type Scene,
} from "./scene.ts";

export const WAVES_PERIOD_MS = 16_000;
const WAVE_STEP = 4;
const MAIN_WEIGHT = 0.65;
const SIDE_WEIGHT = 0.35;
const LASER_COUNT = 8;
const EQ_BAR_COUNT = 32;
const SPOT_COUNT = 12;
const WASH_COUNT = 3;
const BLOB_COUNT = 5;

const WAVES = [
	{ hue: 300, freq: 2, speed: 1, amp: 34 },
	{ hue: 270, freq: 3, speed: -2, amp: 26 },
	{ hue: 190, freq: 2, speed: 2, amp: 30 },
	{ hue: 160, freq: 4, speed: -1, amp: 20 },
	{ hue: 330, freq: 5, speed: 3, amp: 16 },
] as const;

/** Glowing waveforms through the middle. Frequencies and speeds are whole numbers, so the loop closes. */
function drawWaves(brush: CanvasRenderingContext2D, phase: number): void {
	brush.lineWidth = 2;
	for (const wave of WAVES) {
		brush.strokeStyle = `hsla(${wave.hue}, 100%, 62%, 0.85)`;
		brush.shadowColor = `hsl(${wave.hue}, 100%, 60%)`;
		brush.shadowBlur = 10;
		brush.beginPath();
		for (let px = 0; px <= CANVAS_WIDTH; px += WAVE_STEP) {
			const along = px / CANVAS_WIDTH;
			const envelope = Math.sin(Math.PI * along);
			const main = Math.sin(
				TAU * (wave.freq * along + wave.speed * phase)
			);
			const side = Math.sin(
				TAU * (wave.freq * 2 * along - wave.speed * phase)
			);
			const py =
				CANVAS_HEIGHT / 2 +
				wave.amp * envelope * (main * MAIN_WEIGHT + side * SIDE_WEIGHT);
			if (px === 0) brush.moveTo(px, py);
			else brush.lineTo(px, py);
		}
		brush.stroke();
	}
	brush.shadowBlur = 0;
}

const lasers: Scene = {
	name: "Lasers",
	mount(parent) {
		const root = createRoot(parent, "lasers");
		const beams = div("tv-laser-beams");
		repeat(beams, "tv-laser", LASER_COUNT);
		root.append(div("tv-haze"), beams);
		return NO_HANDLE;
	},
};

const soundWaves: Scene = {
	name: "Sound waves",
	mount(parent, context) {
		const root = createRoot(parent, "waves");
		const bars = div("tv-eq");
		repeat(bars, "tv-eq-bar", EQ_BAR_COUNT);
		root.append(div("tv-wave-bg"), bars);
		return paintOn(root, WAVES_PERIOD_MS, drawWaves, context);
	},
};

const discoBall: Scene = {
	name: "Disco ball",
	mount(parent) {
		const root = createRoot(parent, "disco");
		const spots = div("tv-spots");
		repeat(spots, "tv-spot", SPOT_COUNT);
		const floor = div("tv-floor");
		repeat(floor, "tv-floor-wash", WASH_COUNT);
		root.append(floor, spots, div("tv-disco-ball"));
		return NO_HANDLE;
	},
};

const flow: Scene = {
	name: "Flow",
	mount(parent) {
		const root = createRoot(parent, "flow");
		const blobs = div("tv-blobs");
		repeat(blobs, "tv-blob", BLOB_COUNT);
		root.append(blobs);
		return NO_HANDLE;
	},
};

export const partyScenes: readonly Scene[] = [
	lasers,
	soundWaves,
	discoBall,
	flow,
];
