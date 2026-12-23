import { expect, it } from "vitest";

import { boxCamera, fitCamera, viewAt } from "./camera.ts";
import { zurichPoint } from "./cities.ts";
import { europeWindow } from "./lattice.ts";

const card = { x: 700, y: -200, width: 1000, height: 1249 };
const fit = { x: 0, y: 0, width: 1440, height: 900 };
const frames = { start: boxCamera(card), fit };

it("lays the Europe map's window exactly over the card's map box", () => {
	const camera = boxCamera(card);
	expect(camera.scale).toBeCloseTo(card.height / europeWindow.height, 9);
	expect(camera.zurichX).toBeCloseTo(
		card.x + zurichPoint.x * camera.scale,
		9
	);
	expect(camera.zurichY).toBeCloseTo(
		card.y + zurichPoint.y * camera.scale,
		9
	);
});

it("starts on the card's map with only the Europe connections", () => {
	const view = viewAt(0, frames);
	expect(view.camera).toEqual(frames.start);
	expect(view.reveal).toBe(0);
	expect(view.europeLinks).toBe(1);
	expect(view.links).toBe(0);
});

it("ends on the whole world with only the world's connections", () => {
	const view = viewAt(1, frames);
	expect(view.camera.scale).toBeCloseTo(fitCamera(fit).scale, 9);
	expect(view.reveal).toBe(1);
	expect(view.europeLinks).toBe(0);
	expect(view.links).toBe(1);
});

it("zooms out steadily, never back in", () => {
	let scale = Infinity;
	for (let step = 0; step <= 20; step++) {
		const next = viewAt(step / 20, frames).camera.scale;
		expect(next).toBeLessThanOrEqual(scale);
		scale = next;
	}
});
