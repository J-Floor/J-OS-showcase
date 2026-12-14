// @vitest-environment happy-dom
import { createRoot } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useTopbarFold } from "./useTopbarFold.ts";

type Watch = { callback: () => void; targets: Set<Element> };

/** The observers the hook made. The tests fire them by hand, so no layout or
 * timing is involved. */
const resizeWatches: Watch[] = [];
const mutationWatches: Watch[] = [];

class FakeResizeObserver {
	private readonly watch: Watch;
	constructor(callback: () => void) {
		this.watch = { callback, targets: new Set() };
		resizeWatches.push(this.watch);
	}
	observe(target: Element): void {
		this.watch.targets.add(target);
	}
	disconnect(): void {
		this.watch.targets.clear();
	}
}

class FakeMutationObserver {
	private readonly watch: Watch;
	constructor(callback: () => void) {
		this.watch = { callback, targets: new Set() };
		mutationWatches.push(this.watch);
	}
	observe(target: Element): void {
		this.watch.targets.add(target);
	}
	disconnect(): void {
		this.watch.targets.clear();
	}
}

/** Gives an element the width layout would give it. */
function size(
	element: Element,
	property: "clientWidth" | "scrollWidth" | "offsetWidth",
	value: number
): void {
	Object.defineProperty(element, property, { value, configurable: true });
}

type Bar = {
	bar: HTMLElement;
	heading: HTMLElement;
	field: HTMLElement;
	icon: HTMLElement;
	actions: HTMLElement;
};

/** A bar laid out like the app's: heading, search field, search icon, actions. */
function buildBar(width: number): Bar {
	const bar = document.createElement("header");
	bar.style.paddingLeft = "0px";
	bar.style.paddingRight = "0px";
	bar.style.columnGap = "8px";
	const heading = document.createElement("h1");
	const crumb = document.createElement("span");
	heading.append(crumb);
	const field = document.createElement("div");
	const icon = document.createElement("div");
	const actions = document.createElement("div");
	bar.append(heading, field, icon, actions);
	document.body.append(bar);
	size(bar, "clientWidth", width);
	size(crumb, "scrollWidth", 183);
	size(icon, "offsetWidth", 32);
	size(actions, "scrollWidth", 184);
	return { bar, heading, field, icon, actions };
}

let mounted: { isFolded: () => boolean; dispose: () => void } | undefined;

function mount(references: {
	bar: () => HTMLElement | undefined;
	actions: () => HTMLElement | undefined;
}) {
	createRoot((dispose) => {
		const isFolded = useTopbarFold(references);
		mounted = { isFolded, dispose };
	});
	if (!mounted) throw new Error("the hook did not mount");
	return mounted;
}

beforeEach(() => {
	vi.stubGlobal("ResizeObserver", FakeResizeObserver);
	vi.stubGlobal("MutationObserver", FakeMutationObserver);
});

afterEach(() => {
	mounted?.dispose();
	mounted = undefined;
	resizeWatches.length = 0;
	mutationWatches.length = 0;
	document.body.innerHTML = "";
	Reflect.deleteProperty(document, "fonts");
	vi.unstubAllGlobals();
});

describe("useTopbarFold", () => {
	it("measures on mount: a phone bar folds the icons", () => {
		const { bar, actions } = buildBar(300);
		const { isFolded } = mount({ bar: () => bar, actions: () => actions });
		expect(isFolded()).toBe(true);
	});

	it("keeps the icons on a wide bar", () => {
		const { bar, actions } = buildBar(1100);
		const { isFolded } = mount({ bar: () => bar, actions: () => actions });
		expect(isFolded()).toBe(false);
	});

	it("counts the search icon, not the field, once the field is hidden", () => {
		// 183 heading + 184 actions + 16 gaps = 383: fits in 400 with the field
		// shown (it counts 0), but not with the icon (32) in its place.
		const shown = buildBar(400);
		const isShownFolded = mount({
			bar: () => shown.bar,
			actions: () => shown.actions,
		}).isFolded;
		expect(isShownFolded()).toBe(false);
		mounted?.dispose();
		document.body.innerHTML = "";

		const collapsed = buildBar(400);
		collapsed.field.style.display = "none";
		const isCollapsedFolded = mount({
			bar: () => collapsed.bar,
			actions: () => collapsed.actions,
		}).isFolded;
		expect(isCollapsedFolded()).toBe(true);
	});

	it("re-measures when the bar's size changes", () => {
		const { bar, actions } = buildBar(1100);
		const { isFolded } = mount({ bar: () => bar, actions: () => actions });
		expect(isFolded()).toBe(false);

		size(bar, "clientWidth", 300);
		const resize = resizeWatches.at(0);
		expect(resize).toBeDefined();
		resize?.callback();
		expect(isFolded()).toBe(true);
	});

	it("observes the bar and the actions, never the heading", () => {
		const { bar, heading, actions } = buildBar(1100);
		mount({ bar: () => bar, actions: () => actions });
		const targets = resizeWatches.at(0)?.targets;
		expect(targets?.has(bar)).toBe(true);
		expect(targets?.has(actions)).toBe(true);
		expect(targets?.has(heading)).toBe(false);
	});

	it("re-attaches to a remounted actions group and re-measures", () => {
		const { bar, actions } = buildBar(1100);
		let current: HTMLElement = actions;
		const { isFolded } = mount({ bar: () => bar, actions: () => current });
		expect(isFolded()).toBe(false);

		const replacement = document.createElement("div");
		size(replacement, "scrollWidth", 1000);
		actions.replaceWith(replacement);
		current = replacement;
		const mutation = mutationWatches.at(0);
		expect(mutation).toBeDefined();
		mutation?.callback();

		const resize = resizeWatches.at(0);
		expect(resize?.targets.has(replacement)).toBe(true);
		expect(resize?.targets.has(actions)).toBe(false);
		expect(isFolded()).toBe(true);
	});

	it("disconnects both observers on cleanup", () => {
		const { bar, actions } = buildBar(1100);
		mount({ bar: () => bar, actions: () => actions });
		expect(resizeWatches.at(0)?.targets.size).toBeGreaterThan(0);
		expect(mutationWatches.at(0)?.targets.size).toBeGreaterThan(0);

		mounted?.dispose();
		mounted = undefined;
		expect(resizeWatches.at(0)?.targets.size).toBe(0);
		expect(mutationWatches.at(0)?.targets.size).toBe(0);
	});

	it("re-measures once web fonts are ready", async () => {
		const { bar, actions } = buildBar(1100);
		let finishLoading: (() => void) | undefined;
		const ready = new Promise<void>((resolve) => {
			finishLoading = resolve;
		});
		Object.defineProperty(document, "fonts", {
			value: { ready },
			configurable: true,
		});
		const { isFolded } = mount({ bar: () => bar, actions: () => actions });
		expect(isFolded()).toBe(false);

		// Fonts change the heading's text width, with no observer firing.
		size(bar, "clientWidth", 300);
		finishLoading?.();
		await ready;
		expect(isFolded()).toBe(true);
	});
});
