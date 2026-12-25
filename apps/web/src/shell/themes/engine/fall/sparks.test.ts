import { describe, expect, it, vi } from "vitest";

import { createSparks, MAX_SPARKS, type Thrown } from "./sparks.ts";

function spark(overrides: Partial<Thrown> = {}): Thrown {
	return {
		x: 0,
		y: 0,
		velocityX: 0,
		velocityY: 0,
		radius: 1,
		colour: "#000000",
		gravity: 0,
		fade: 0,
		...overrides,
	};
}

/** A canvas context that records what is drawn, and the fill colour at each fill. */
function recorder() {
	const fills: string[] = [];
	const arcs: number[][] = [];
	const context = {
		fillStyle: "",
		strokeStyle: "",
		globalAlpha: 1,
		lineWidth: 1,
		lineCap: "butt",
		arc: vi.fn((...args: number[]) => arcs.push(args)),
		beginPath: vi.fn(),
		fill: vi.fn(() => fills.push(context.fillStyle)),
		stroke: vi.fn(),
		moveTo: vi.fn(),
		lineTo: vi.fn(),
	};
	return {
		context: context as unknown as CanvasRenderingContext2D,
		raw: context,
		fills,
		arcs,
	};
}

describe("createSparks", () => {
	it("falls under gravity", () => {
		const sparks = createSparks();
		sparks.throw([spark({ gravity: 100 })]);
		const { context, raw } = recorder();
		sparks.step(1, 1000);
		sparks.draw(context);
		expect(raw.arc).toHaveBeenCalledWith(0, 100, 1, 0, expect.any(Number));
	});

	it("slows its speed by its drag each second", () => {
		const sparks = createSparks();
		sparks.throw([spark({ velocityX: 10, drag: 1 })]);
		const { context, raw } = recorder();
		sparks.step(0.1, 1000);
		sparks.draw(context);
		expect(raw.arc.mock.calls[0][0]).toBeCloseTo(0.9, 6);
	});

	it("fades, and is gone once it shows nothing", () => {
		const sparks = createSparks();
		sparks.throw([spark({ fade: 2 })]);
		sparks.step(1, 1000);
		expect(sparks.count).toBe(0);
	});

	it("stays while it still shows", () => {
		const sparks = createSparks();
		sparks.throw([spark({ fade: 0.5 })]);
		sparks.step(1, 1000);
		expect(sparks.count).toBe(1);
	});

	it("starts with the opacity its thrower gives it", () => {
		const sparks = createSparks();
		sparks.throw([spark({ fade: 1, opacity: 0.5 })]);
		sparks.step(0.6, 1000);
		expect(sparks.count).toBe(0);
	});

	it("leaves once it is 10px below the floor", () => {
		const sparks = createSparks();
		sparks.throw([spark({ y: 500 })]);
		sparks.step(0, 100);
		expect(sparks.count).toBe(0);
	});

	it(`keeps only the newest ${MAX_SPARKS}`, () => {
		const sparks = createSparks();
		sparks.throw(
			Array.from({ length: MAX_SPARKS + 50 }, (_, index) =>
				spark({ x: index })
			)
		);
		expect(sparks.count).toBe(MAX_SPARKS);
		const { context, raw } = recorder();
		sparks.draw(context);
		expect(raw.arc).toHaveBeenCalledTimes(MAX_SPARKS);
		expect(raw.arc.mock.calls[0][0]).toBe(50);
	});

	it("draws a trail as a streak back along its velocity", () => {
		const sparks = createSparks();
		sparks.throw([
			spark({
				x: 100,
				y: 100,
				velocityX: 100,
				velocityY: 0,
				hasTrail: true,
			}),
		]);
		const { context, raw } = recorder();
		sparks.draw(context);
		expect(raw.moveTo).toHaveBeenCalledWith(100 - 100 * 0.045, 100);
		expect(raw.lineTo).toHaveBeenCalledWith(100, 100);
		expect(raw.stroke).toHaveBeenCalledOnce();
		expect(raw.arc).not.toHaveBeenCalled();
	});

	it("forgets every spark on clear", () => {
		const sparks = createSparks();
		sparks.throw([spark(), spark()]);
		sparks.clear();
		expect(sparks.count).toBe(0);
	});
});
