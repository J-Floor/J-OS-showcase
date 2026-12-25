import type { Theme } from "@j-os/design-system";
import { vi } from "vitest";

import type { Spark, Stage, Surface } from "./look.ts";

/** A stage the tests drive by hand: `frame` is the only clock, `press` is a
 *  press where no control lies, and `sparks` is everything thrown so far. */
export type FakeStage = {
	stage: Stage;
	frame: (seconds: number) => void;
	press: (x: number, y: number) => void;
	setSurfaces: (surfaces: readonly Surface[]) => void;
	sparks: Spark[];
	/** How many frame subscriptions were ever made. */
	subscriptions: () => number;
	/** How many of them have not been stopped yet. */
	active: () => number;
};

const WIDTH = 800;
const HEIGHT = 600;
const NOW = new Date("2027-04-16T12:00:00Z");

export function fakeStage(
	options: { theme?: Theme; isStill?: boolean; now?: Date } = {}
): FakeStage {
	const steps: ((seconds: number, time: number) => void)[] = [];
	const presses: ((x: number, y: number) => void)[] = [];
	const sparks: Spark[] = [];
	const placers = new Set<() => void>();
	let surfaces: readonly Surface[] = [];
	let subscriptions = 0;
	const root = document.createElement("div");
	Object.defineProperty(root, "clientWidth", { value: WIDTH });
	Object.defineProperty(root, "clientHeight", { value: HEIGHT });
	const stage: Stage = {
		root,
		theme: () => options.theme ?? "light",
		isStill: () => options.isStill ?? false,
		now: () => options.now ?? NOW,
		surfaces: () => surfaces,
		throwSparks: (batch) => {
			sparks.push(...batch);
		},
		clearSparks: () => {
			sparks.length = 0;
		},
		onSurfaces: (place) => {
			placers.add(place);
			return () => {
				placers.delete(place);
			};
		},
		onFrame: (step) => {
			subscriptions += 1;
			steps.push(step);
			return () => {
				const index = steps.indexOf(step);
				if (index >= 0) steps.splice(index, 1);
			};
		},
		onFreePress: (press) => {
			presses.push(press);
			return () => {
				const index = presses.indexOf(press);
				if (index >= 0) presses.splice(index, 1);
			};
		},
	};
	return {
		stage,
		frame: (seconds) => {
			for (const step of [...steps]) step(seconds, 0);
		},
		press: (x, y) => {
			for (const press of [...presses]) press(x, y);
		},
		setSurfaces: (next) => {
			surfaces = next;
			for (const place of placers) place();
		},
		sparks,
		subscriptions: () => subscriptions,
		active: () => steps.length,
	};
}

/** Gives an element a fixed box on screen, as the browser would lay it out. */
export function boxAt(
	element: Element,
	box: { left: number; top: number; width: number; height: number }
): void {
	vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
		...box,
		x: box.left,
		y: box.top,
		right: box.left + box.width,
		bottom: box.top + box.height,
		toJSON: () => box,
	});
}

/** A surface of the page, in window coordinates. */
export function surfaceAt(
	id: number,
	box: { x: number; y: number; width: number },
	options: { isCard?: boolean; clipTop?: number; clipBottom?: number } = {}
): Surface {
	return {
		id,
		x: box.x,
		y: box.y,
		width: box.width,
		clipTop: options.clipTop ?? 0,
		clipBottom: options.clipBottom ?? HEIGHT,
		isCard: options.isCard ?? true,
	};
}
