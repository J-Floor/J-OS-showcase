import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { easeInOut, glideDuration, magnet, magnetStop } from "./magnet.ts";

const stops = [1000, 1800];

it.each([
	["far before the first stop", 0, undefined],
	["just before the first stop", 800, 1000],
	["just after the first stop", 1200, 1000],
	["exactly on a stop", 1000, undefined],
	["nearer the second stop", 1600, 1800],
	["midway, out of reach of both", 1400, undefined],
	["past the last stop", 2200, undefined],
])("%s", (_name, position, expected) => {
	expect(magnetStop(position, stops, 300)).toBe(expected);
});

it("does nothing without stops", () => {
	expect(magnetStop(10, [], 300)).toBeUndefined();
});

it.each([
	[0, 0],
	[0.25, 0.0625],
	[0.5, 0.5],
	[0.75, 0.9375],
	[1, 1],
])("eases %s of the way to %s", (progress, eased) => {
	expect(easeInOut(progress)).toBeCloseTo(eased);
});

it("glides longer for a longer pull, within limits", () => {
	expect(glideDuration(0, 1000)).toBe(450);
	expect(glideDuration(-500, 1000)).toBe(750);
	expect(glideDuration(5000, 1000)).toBe(1100);
});

function fire(...names: string[]) {
	for (const name of names) window.dispatchEvent(new Event(name));
}
function rest() {
	vi.advanceTimersByTime(3000);
}

describe("on the page", () => {
	const FINALE_TOP = 100;
	let release: () => void;

	beforeEach(() => {
		vi.useFakeTimers();
		vi.stubGlobal("matchMedia", () => ({ matches: true }));
		vi.stubGlobal("scrollTo", vi.fn());
		const track = document.createElement("div");
		track.getBoundingClientRect = () => new DOMRect(0, FINALE_TOP, 10, 10);
		release = magnet(track);
	});
	afterEach(() => {
		release();
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it("glides to the finale once the page rests near it", () => {
		fire("scroll");
		rest();
		expect(scrollTo).toHaveBeenLastCalledWith({
			top: FINALE_TOP,
			behavior: "instant",
		});
	});

	it.each([
		["a finger", "touchstart", "touchend"],
		["the mouse on the scrollbar", "mousedown", "mouseup"],
	])(
		"stays still under %s, and glides after it lets go",
		(_name, down, up) => {
			fire(down, "scroll");
			rest();
			expect(scrollTo).not.toHaveBeenCalled();
			fire(up);
			rest();
			expect(scrollTo).toHaveBeenCalled();
		}
	);

	it("knows the scrollbar was let go when the mouse moves with no button down", () => {
		fire("mousedown", "scroll");
		window.dispatchEvent(new MouseEvent("mousemove", { buttons: 1 }));
		rest();
		expect(scrollTo).not.toHaveBeenCalled();
		window.dispatchEvent(new MouseEvent("mousemove", { buttons: 0 }));
		rest();
		expect(scrollTo).toHaveBeenCalled();
	});

	it("drops a pull that is due when the reader presses a key", () => {
		fire("scroll", "keydown");
		rest();
		expect(scrollTo).not.toHaveBeenCalled();
	});
});
