// @vitest-environment happy-dom
import { createRoot } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TopbarActionId } from "./topbarFold.ts";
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

const ACTION_IDS: readonly TopbarActionId[] = [
	"shortcuts",
	"notifications",
	"music",
	"theme",
	"settings",
	"signout",
];
const ICON = 40;
const HEADING = 183;

type Bar = {
	bar: HTMLElement;
	heading: HTMLElement;
	field: HTMLElement;
	icon: HTMLElement;
	group: HTMLElement;
	action: (id: TopbarActionId) => HTMLElement;
};

/** A bar laid out like the app's: heading, search field, search icon, and the
 * action group of `[data-topbar-action]` wrappers. Each action is `ICON` wide
 * unless `widths` says otherwise; `0` is an action that renders nothing. */
function buildBar(
	width: number,
	widths: Partial<Record<TopbarActionId, number>> = {}
): Bar {
	const bar = document.createElement("header");
	bar.style.paddingLeft = "0px";
	bar.style.paddingRight = "0px";
	bar.style.columnGap = "8px";
	const heading = document.createElement("h1");
	const crumb = document.createElement("span");
	heading.append(crumb);
	const field = document.createElement("div");
	const icon = document.createElement("div");
	const group = document.createElement("div");
	group.style.columnGap = "8px";
	for (const id of ACTION_IDS) {
		const wrapper = document.createElement("div");
		wrapper.dataset.topbarAction = id;
		size(wrapper, "offsetWidth", widths[id] ?? ICON);
		group.append(wrapper);
	}
	bar.append(heading, field, icon, group);
	document.body.append(bar);
	size(bar, "clientWidth", width);
	size(crumb, "scrollWidth", HEADING);
	size(icon, "offsetWidth", 32);
	return {
		bar,
		heading,
		field,
		icon,
		group,
		action: (id) => {
			const found = group.querySelector<HTMLElement>(
				`[data-topbar-action="${id}"]`
			);
			if (!found) throw new Error(`no action ${id}`);
			return found;
		},
	};
}

let mounted:
	| { folded: () => ReadonlySet<TopbarActionId>; dispose: () => void }
	| undefined;

function mount(references: {
	bar: () => HTMLElement | undefined;
	actions: () => HTMLElement | undefined;
}) {
	createRoot((dispose) => {
		const folded = useTopbarFold(references);
		mounted = { folded, dispose };
	});
	if (!mounted) throw new Error("the hook did not mount");
	return mounted;
}

function mountBar(built: Bar) {
	return mount({ bar: () => built.bar, actions: () => built.group });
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
	it("measures on mount: a phone bar folds the actions it cannot fit", () => {
		// The field shows, so it counts 0: 358 - 183 - 16 = 159 is left for the
		// actions and the menu. Notifications and theme fit beside the menu.
		const { folded } = mountBar(buildBar(358));
		expect(folded()).toEqual(
			new Set(["music", "settings", "signout", "shortcuts"])
		);
	});

	it("keeps every action on a wide bar", () => {
		const { folded } = mountBar(buildBar(1100));
		expect(folded()).toEqual(new Set());
	});

	it("counts the search icon, not the field, once the field is hidden", () => {
		// The four actions take 184px. With the field shown it counts 0, so the
		// 201px left beside the heading hold them. With the icon (32) in its
		// place only 169px are left.
		const widths = {
			notifications: ICON,
			theme: ICON,
			settings: ICON,
			signout: ICON,
			music: 0,
			shortcuts: 0,
		};
		const shown = buildBar(400, widths);
		expect(mountBar(shown).folded()).toEqual(new Set());
		mounted?.dispose();
		document.body.innerHTML = "";

		const collapsed = buildBar(400, widths);
		collapsed.field.style.display = "none";
		expect(mountBar(collapsed).folded()).toEqual(
			new Set(["settings", "signout"])
		);
	});

	it("re-measures when the bar's size changes", () => {
		const built = buildBar(1100);
		const { folded } = mountBar(built);
		expect(folded()).toEqual(new Set());

		size(built.bar, "clientWidth", 300);
		const resize = resizeWatches.at(0);
		expect(resize).toBeDefined();
		resize?.callback();
		expect(folded().size).toBeGreaterThan(0);
	});

	it("returns the same set while a re-measure decides the same thing", () => {
		const built = buildBar(358);
		const { folded } = mountBar(built);
		const first = folded();
		expect(first.size).toBeGreaterThan(0);

		// Folding takes the folded actions out of flow. Their own widths and
		// the bar's do not change, so the decision does not either.
		for (const id of first) {
			const action = built.action(id);
			action.style.position = "absolute";
			action.style.visibility = "hidden";
		}
		resizeWatches.at(0)?.callback();
		expect(folded()).toBe(first);
	});

	it("returns a new set once the decision changes", () => {
		const built = buildBar(358);
		const { folded } = mountBar(built);
		const first = folded();

		size(built.bar, "clientWidth", 1100);
		resizeWatches.at(0)?.callback();
		expect(folded()).not.toBe(first);
		expect(folded()).toEqual(new Set());
	});

	it("observes only the bar, whose size folding leaves alone", () => {
		const built = buildBar(1100);
		mountBar(built);
		expect([...(resizeWatches.at(0)?.targets ?? [])]).toEqual([built.bar]);
	});

	it("re-measures a remounted actions group", () => {
		const built = buildBar(358);
		let current: HTMLElement = built.group;
		const { folded } = mount({
			bar: () => built.bar,
			actions: () => current,
		});
		expect(folded().size).toBeGreaterThan(0);

		const replacement = document.createElement("div");
		for (const id of ACTION_IDS) {
			const wrapper = document.createElement("div");
			wrapper.dataset.topbarAction = id;
			size(wrapper, "offsetWidth", id === "theme" ? ICON : 0);
			replacement.append(wrapper);
		}
		built.group.replaceWith(replacement);
		current = replacement;
		mutationWatches.at(0)?.callback();

		expect(folded()).toEqual(new Set());
	});

	it("re-measures when the music button appears inside its action", () => {
		// The seasonal theme is off: music is 0 wide. Its wrapper gains the
		// button when the theme turns on, which only the bar's mutation
		// observer sees.
		const built = buildBar(358, {
			notifications: ICON,
			theme: ICON,
			settings: ICON,
			signout: ICON,
			music: 0,
			shortcuts: 0,
		});
		const { folded } = mountBar(built);
		expect(folded()).toEqual(new Set(["settings", "signout"]));

		const music = built.action("music");
		size(music, "offsetWidth", ICON);
		music.append(document.createElement("button"));
		const mutation = mutationWatches.at(0);
		expect(mutation?.targets.has(built.bar)).toBe(true);
		mutation?.callback();
		expect(folded()).toEqual(new Set(["music", "settings", "signout"]));
	});

	it("disconnects both observers on cleanup", () => {
		const built = buildBar(1100);
		mountBar(built);
		expect(resizeWatches.at(0)?.targets.size).toBeGreaterThan(0);
		expect(mutationWatches.at(0)?.targets.size).toBeGreaterThan(0);

		mounted?.dispose();
		mounted = undefined;
		expect(resizeWatches.at(0)?.targets.size).toBe(0);
		expect(mutationWatches.at(0)?.targets.size).toBe(0);
	});

	it("re-measures once web fonts are ready", async () => {
		const built = buildBar(1100);
		let finishLoading: (() => void) | undefined;
		const ready = new Promise<void>((resolve) => {
			finishLoading = resolve;
		});
		Object.defineProperty(document, "fonts", {
			value: { ready },
			configurable: true,
		});
		const { folded } = mountBar(built);
		expect(folded()).toEqual(new Set());

		// Fonts change the heading's text width, with no observer firing.
		size(built.bar, "clientWidth", 300);
		finishLoading?.();
		await ready;
		expect(folded().size).toBeGreaterThan(0);
	});
});
