import { expect, it, vi, type Mock } from "vitest";

import type { Scene } from "./scene.ts";

/** A 2D context that records every call (any method exists) and keeps assigned properties. For tests only.
 * Pass `assignments` to also log every property assignment, in order, as [name, value]. */
function fakeContext(
	assignments?: [string, unknown][]
): CanvasRenderingContext2D {
	const store: Record<string | symbol, unknown> = {};
	return new Proxy(store, {
		// Symbol lookups (iterator, toStringTag) stay undefined so equality checks can inspect the proxy.
		get: (target, key) =>
			typeof key === "symbol" ? target[key] : (target[key] ??= vi.fn()),
		set: (target, key, value: unknown) => {
			target[key] = value;
			if (assignments && typeof key === "string")
				assignments.push([key, value]);
			return true;
		},
	}) as unknown as CanvasRenderingContext2D;
}

type Frames = {
	/** Runs every queued callback once with this timestamp. */
	run: (now: number) => void;
	pending: () => number;
	cancelled: Mock;
};

/** Replaces requestAnimationFrame with a queue the test drives by hand. Undo with vi.unstubAllGlobals(). */
export function fakeFrames(): Frames {
	let queue: FrameRequestCallback[] = [];
	const cancelled = vi.fn();
	vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
		queue.push(callback);
		return queue.length;
	});
	vi.stubGlobal("cancelAnimationFrame", cancelled);
	return {
		run: (now) => {
			const batch = queue;
			queue = [];
			for (const callback of batch) callback(now);
		},
		pending: () => queue.length,
		cancelled,
	};
}

/** Fakes the frame queue and gives every canvas the same recording 2D context. Undo with vi.unstubAllGlobals() and vi.restoreAllMocks(). */
export function stubCanvas(assignments?: [string, unknown][]): {
	frames: Frames;
	context: CanvasRenderingContext2D;
} {
	const frames = fakeFrames();
	const context = fakeContext(assignments);
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
		context
	);
	return { frames, context };
}

const FIRST_FRAME_MS = 1000;
const ODD_FRAME_MS = 7777;
/** One period minus this is phase just under 1. */
const JUST_BEFORE_END_MS = 0.0001;

type Spied = "arc" | "clearRect" | "fillRect" | "lineTo" | "moveTo" | "stroke";

/** The recorded arguments of every call to one canvas method. */
export function callsOf(
	context: CanvasRenderingContext2D,
	method: Spied
): unknown[][] {
	return vi.mocked(context[method]).mock.calls;
}

/** One `it` per scene: it mounts a root and its marker, survives a few frames, and leaves no frame pending after stop. */
export function itMountsAndStops(
	scenes: readonly Scene[],
	markers: readonly string[],
	lastFrameMs: number
): void {
	for (const [index, scene] of scenes.entries()) {
		it(`${scene.name} mounts and stops cleanly`, () => {
			const { frames } = stubCanvas();
			const parent = document.createElement("div");
			const handle = scene.mount(parent, { isVisible: () => true });
			expect(parent.querySelector(".tv-scene-root")).not.toBeNull();
			expect(parent.querySelector(markers[index] ?? "")).not.toBeNull();
			for (const now of [0, FIRST_FRAME_MS, ODD_FRAME_MS, lastFrameMs]) {
				expect(() => {
					frames.run(now);
				}).not.toThrow();
			}
			handle.stop();
			frames.run(lastFrameMs + FIRST_FRAME_MS);
			expect(frames.pending()).toBe(0);
		});
	}
}

/** Every number the scene hands to the canvas for one frame at `now`, then every number inside the colours it assigns (alpha terms live there). */
function numbersAt(scene: Scene, now: number): number[] {
	const assignments: [string, unknown][] = [];
	const { frames, context } = stubCanvas(assignments);
	const handle = scene.mount(document.createElement("div"), {
		isVisible: () => true,
	});
	frames.run(now);
	handle.stop();
	const geometry = (["arc", "fillRect", "moveTo", "lineTo"] as const)
		.flatMap((method) => callsOf(context, method).flat())
		.filter((value): value is number => typeof value === "number");
	const colours = assignments
		.filter(([name]) =>
			["fillStyle", "strokeStyle", "shadowColor"].includes(name)
		)
		.flatMap(([, value]) =>
			typeof value === "string"
				? (value.match(/-?\d+(?:\.\d+)?/gu) ?? []).map(Number)
				: [-1]
		);
	return [...geometry, ...colours];
}

/** The scene paints the end of its loop (a hair before the period) like its start, number by number. Call from a test body. */
export function expectNoSeam(scene: Scene, periodMs: number): void {
	const start = numbersAt(scene, 0);
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	const end = numbersAt(scene, periodMs - JUST_BEFORE_END_MS);
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	expect(start.length).toBeGreaterThan(0);
	expect(end).toHaveLength(start.length);
	for (const [position, value] of start.entries()) {
		expect(end[position]).toBeCloseTo(value, 2);
	}
}
