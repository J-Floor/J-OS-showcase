import { afterEach, expect, it, vi } from "vitest";

import { hash, noop, startPainter } from "./canvas.ts";
import { fakeFrames, stubCanvas } from "./fake-canvas.ts";

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function setup(visible: { value: boolean }) {
	const { frames, context } = stubCanvas();
	const draw = vi.fn();
	const stop = startPainter({
		canvas: document.createElement("canvas"),
		periodMs: 4000,
		draw,
		isVisible: () => visible.value,
	});
	return { frames, context, draw, stop };
}

it("draws the loop phase on each visible frame, at most about every 33 ms", () => {
	const { frames, context, draw } = setup({ value: true });
	frames.run(1000);
	expect(draw).toHaveBeenCalledTimes(1);
	expect(draw).toHaveBeenLastCalledWith(context, 0.25);
	// tsgolint-disable-next-line unbound-method -- the fake context's methods are vi.fn spies, not real methods
	expect(context.clearRect).toHaveBeenCalledTimes(1);
	frames.run(1010);
	expect(draw).toHaveBeenCalledTimes(1);
	frames.run(1100);
	expect(draw).toHaveBeenCalledTimes(2);
});

it("wraps the phase at the period", () => {
	const { frames, draw } = setup({ value: true });
	frames.run(4000);
	expect(draw).toHaveBeenLastCalledWith(expect.anything(), 0);
});

it("keeps scheduling but does not draw while hidden", () => {
	const visible = { value: false };
	const { frames, draw } = setup(visible);
	frames.run(1000);
	expect(draw).not.toHaveBeenCalled();
	expect(frames.pending()).toBe(1);
	visible.value = true;
	frames.run(1100);
	expect(draw).toHaveBeenCalledTimes(1);
});

it("stops drawing and scheduling after stop", () => {
	const { frames, draw, stop } = setup({ value: true });
	frames.run(1000);
	stop();
	expect(frames.cancelled).toHaveBeenCalledTimes(1);
	frames.run(1100);
	expect(draw).toHaveBeenCalledTimes(1);
	expect(frames.pending()).toBe(0);
});

it("schedules no further frame when draw stops the painter", () => {
	const { frames } = stubCanvas();
	const handle = { stop: noop };
	handle.stop = startPainter({
		canvas: document.createElement("canvas"),
		periodMs: 1000,
		draw: () => {
			handle.stop();
		},
		isVisible: () => true,
	});
	frames.run(1000);
	expect(frames.pending()).toBe(0);
});

it("does nothing when the canvas has no 2D context", () => {
	const frames = fakeFrames();
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
	const stop = startPainter({
		canvas: document.createElement("canvas"),
		periodMs: 1000,
		draw: vi.fn(),
		isVisible: () => true,
	});
	expect(frames.pending()).toBe(0);
	expect(() => {
		stop();
	}).not.toThrow();
});

it("hash is deterministic and stays in [0, 1)", () => {
	expect(hash(7)).toBe(hash(7));
	for (let seed = 0; seed < 200; seed += 1) {
		expect(hash(seed)).toBeGreaterThanOrEqual(0);
		expect(hash(seed)).toBeLessThan(1);
	}
});
