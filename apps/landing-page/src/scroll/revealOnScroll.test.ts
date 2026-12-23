import { afterEach, expect, it, vi } from "vitest";

import { entranceFor, revealOnScroll } from "./revealOnScroll.ts";

afterEach(() => {
	vi.unstubAllGlobals();
});

it.each([
	["its top is inside the line", { ratio: 0.01, isBelow: true }, "play"],
	["well inside", { ratio: 0.6, isBelow: false }, "play"],
	["wholly below the line", { ratio: 0, isBelow: true }, "rewind"],
	["wholly scrolled past upward", { ratio: 0, isBelow: false }, "keep"],
] as const)("%s", (_name, sighting, expected) => {
	expect(entranceFor(sighting)).toBe(expected);
});

type Entry = {
	intersectionRatio: number;
	boundingClientRect: { top: number };
	rootBounds: { top: number };
};
type Callback = (entries: Entry[]) => void;

function stubObserver() {
	const state: { callback?: Callback } = {};
	vi.stubGlobal(
		"IntersectionObserver",
		class {
			constructor(callback: Callback) {
				state.callback = callback;
			}
			observe() {}
			disconnect() {}
		}
	);
	return state;
}

function seen(ratio: number, top: number): Entry {
	return {
		intersectionRatio: ratio,
		boundingClientRect: { top },
		rootBounds: { top: 0 },
	};
}

it("plays on the way down, stays when scrolled past, and replays after going below again", () => {
	vi.stubGlobal("matchMedia", () => ({ matches: true }));
	const state = stubObserver();
	const element = document.createElement("div");
	element.getAnimations = () => [];
	revealOnScroll(element);
	expect(element.hasAttribute("data-armed")).toBe(true);
	state.callback?.([seen(0.5, 100)]);
	expect(element.hasAttribute("data-in")).toBe(true);
	state.callback?.([seen(0, -900)]);
	expect(element.hasAttribute("data-in")).toBe(true);
	state.callback?.([seen(0, 900)]);
	expect(element.hasAttribute("data-in")).toBe(false);
	state.callback?.([seen(0.5, 100)]);
	expect(element.hasAttribute("data-in")).toBe(true);
});

it("leaves the content showing when motion is reduced", () => {
	vi.stubGlobal("matchMedia", () => ({ matches: false }));
	stubObserver();
	const element = document.createElement("div");
	revealOnScroll(element);
	expect(element.hasAttribute("data-armed")).toBe(false);
});

it("does not rewind an entrance that is itself moving the element below the line", () => {
	vi.stubGlobal("matchMedia", () => ({ matches: true }));
	const state = stubObserver();
	const element = document.createElement("div");
	let playState: AnimationPlayState = "running";
	element.getAnimations = () => [{ playState } as Animation];
	revealOnScroll(element);
	state.callback?.([seen(0.1, 800)]);
	state.callback?.([seen(0, 848)]);
	expect(element.hasAttribute("data-in")).toBe(true);
	playState = "finished";
	state.callback?.([seen(0, 900)]);
	expect(element.hasAttribute("data-in")).toBe(false);
});
