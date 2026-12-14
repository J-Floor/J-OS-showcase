/** Canvas painting for the ambient scenes: a small fixed-size canvas, stretched by CSS, drawn from the loop phase. */

export const CANVAS_WIDTH = 480;
export const CANVAS_HEIGHT = 270;

export const TAU = Math.PI * 2;

/** About 30 frames a second is plenty for slow ambience and gentle on the TV. */
const FRAME_MS = 33;

/** Draws one frame. `phase` runs 0 → 1 once per loop; use only integer multiples of it so the loop has no seam. */
export type Draw = (brush: CanvasRenderingContext2D, phase: number) => void;

const HASH_SCALE = 12.9898;
const HASH_AMPLITUDE = 43_758.5453;

/** A fixed 0 ≤ value < 1 for a seed, so particle layouts are the same on every loop. */
export function hash(seed: number): number {
	const value = Math.sin(seed * HASH_SCALE) * HASH_AMPLITUDE;
	return value - Math.floor(value);
}

/** A stop function for something with nothing to stop (no 2D context, pure CSS animation). */
export function noop(): void {
	// Nothing to stop.
}

type PainterOptions = {
	canvas: HTMLCanvasElement;
	periodMs: number;
	draw: Draw;
	/** False while the layer is hidden or the power cover is on: frames are skipped. */
	isVisible: () => boolean;
};

/** Starts the frame loop and returns its stop function. Without a 2D context nothing runs. */
export function startPainter(options: PainterOptions): () => void {
	const { canvas } = options;
	canvas.width = CANVAS_WIDTH;
	canvas.height = CANVAS_HEIGHT;
	const brush = canvas.getContext("2d");
	return brush ? runLoop(brush, options) : noop;
}

function runLoop(
	brush: CanvasRenderingContext2D,
	options: PainterOptions
): () => void {
	const { periodMs, draw, isVisible } = options;
	let frame = 0;
	let isStopped = false;
	// A function, so the check after `draw` is not narrowed away: `draw` may call stop.
	function isDone(): boolean {
		return isStopped;
	}
	let last = Number.NEGATIVE_INFINITY;
	function tick(now: number): void {
		if (isDone()) return;
		if (now - last >= FRAME_MS && isVisible() && !document.hidden) {
			last = now;
			brush.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
			draw(brush, (now % periodMs) / periodMs);
		}
		if (!isDone()) frame = requestAnimationFrame(tick);
	}
	frame = requestAnimationFrame(tick);
	return () => {
		isStopped = true;
		cancelAnimationFrame(frame);
	};
}
