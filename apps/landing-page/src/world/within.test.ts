import { expect, it } from "vitest";

import { within } from "./mapStage.ts";

const canvas = { left: 100, top: 50, width: 800, height: 600 };
const slot = { left: 140, top: 250, width: 400, height: 200 };

it("puts the map slot in the canvas's own pixels", () => {
	expect(within(slot, canvas, { width: 800, height: 600 })).toEqual({
		x: 40,
		y: 200,
		width: 400,
		height: 200,
	});
});

it("undoes the scale of the card around the canvas", () => {
	expect(within(slot, canvas, { width: 1600, height: 1200 })).toEqual({
		x: 80,
		y: 400,
		width: 800,
		height: 400,
	});
});

it("reads an unsized canvas as unscaled", () => {
	expect(within(slot, canvas, { width: 0, height: 0 })).toEqual({
		x: 40,
		y: 200,
		width: 400,
		height: 200,
	});
});
