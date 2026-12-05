import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { enhanceSmoothScroll } from "./smoothScroll.ts";

let fontsLoaded: () => void;
let root: HTMLElement;

beforeEach(() => {
	root = document.createElement("div");
	vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
	const ready = new Promise<void>((resolve) => {
		fontsLoaded = resolve;
	});
	// jsdom has no font loading API.
	Object.defineProperty(document, "fonts", {
		configurable: true,
		value: { ready },
	});
});
afterEach(() => {
	Reflect.deleteProperty(document, "fonts");
	vi.restoreAllMocks();
});

async function flush() {
	await new Promise((resolve) => setTimeout(resolve, 0));
}

it("turns on smooth scrolling only after the page and its fonts load", async () => {
	enhanceSmoothScroll(root);
	await flush();
	expect(root.hasAttribute("data-smooth-scroll")).toBe(false);
	dispatchEvent(new Event("load"));
	await flush();
	expect(root.hasAttribute("data-smooth-scroll")).toBe(false);
	fontsLoaded();
	await flush();
	expect(root.hasAttribute("data-smooth-scroll")).toBe(true);
});
it("turns it on without a load event when the page already loaded", async () => {
	vi.spyOn(document, "readyState", "get").mockReturnValue("complete");
	enhanceSmoothScroll(root);
	fontsLoaded();
	await flush();
	expect(root.hasAttribute("data-smooth-scroll")).toBe(true);
});
it("works where the font loading API is missing", async () => {
	Reflect.deleteProperty(document, "fonts");
	enhanceSmoothScroll(root);
	dispatchEvent(new Event("load"));
	await flush();
	expect(root.hasAttribute("data-smooth-scroll")).toBe(true);
});
it("does nothing once disposed", async () => {
	enhanceSmoothScroll(root)();
	dispatchEvent(new Event("load"));
	fontsLoaded();
	await flush();
	expect(root.hasAttribute("data-smooth-scroll")).toBe(false);
});
