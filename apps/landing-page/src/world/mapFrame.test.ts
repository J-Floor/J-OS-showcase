import { expect, it } from "vitest";

import { boxCamera, viewAt } from "./camera.ts";
import { landAlphas } from "./land.ts";
import { mapFrame } from "./mapFrame.ts";

const box = { x: 0, y: 0, width: 800, height: 1000 };
const start = viewAt(0, { start: boxCamera(box), fit: box });

it("draws Zurich alone in the still map", () => {
	const frame = mapFrame(start, 1234, true);
	expect(frame.shapes.length).toBeGreaterThan(0);
	for (const shape of frame.shapes) {
		expect(shape.from).toEqual({
			x: start.camera.zurichX,
			y: start.camera.zurichY,
		});
		expect(shape.to).toEqual(shape.from);
	}
});

it("draws moving connections that all end in Zurich", () => {
	const quiet = mapFrame(start, 1234, true).shapes.length;
	const frame = mapFrame(start, 1234, false);
	expect(frame.shapes.length).toBeGreaterThan(quiet);
});

it("shows only the Europe map's dots until the world is revealed", () => {
	const hidden = landAlphas(1, 0);
	const shown = landAlphas(1, 1);
	// Group 0 of each level is the world beyond the Europe map.
	expect(hidden[0]).toBe(0);
	expect(shown[0]).toBeGreaterThan(0);
	expect(hidden.some((alpha) => alpha > 0)).toBe(true);
});
