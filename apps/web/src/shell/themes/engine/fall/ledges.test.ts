// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { trackLedges, type LedgeRule } from "./ledges.ts";
import { createSnowField } from "./snow.ts";
import { fakeBrowser, place, type FakeBrowser } from "./testBrowser.ts";

const RULES: readonly LedgeRule[] = [
	{ selector: ".card", cap: 22 },
	{ selector: ".door", cap: 10 },
];

let browser: FakeBrowser;
let tracker: ReturnType<typeof trackLedges> | undefined;
let root: HTMLElement;
const onDirty = vi.fn<(isMoving: boolean) => void>();

function add(
	parent: Element,
	className: string,
	box: [number, number, number, number]
): HTMLElement {
	const element = document.createElement("div");
	element.className = className;
	place(element, box);
	parent.append(element);
	return element;
}

function track() {
	tracker = trackLedges({ root, rules: RULES, onDirty });
	return tracker;
}

/** A measure, then the observers report what it asked them to watch. */
function measureShown() {
	const current = tracker ?? track();
	current.measure();
	browser.show();
	return current.measure();
}

function scroller(): HTMLElement {
	const element = add(root, "content", [0, 100, 800, 500]);
	element.style.overflowY = "auto";
	return element;
}

beforeEach(() => {
	browser = fakeBrowser();
	root = add(document.body, "shell", [0, 0, 1000, 768]);
});

afterEach(() => {
	tracker?.dispose();
	tracker = undefined;
	onDirty.mockClear();
	document.body.innerHTML = "";
	vi.unstubAllGlobals();
});

describe("trackLedges", () => {
	it("finds the elements that match a rule, with its cap", () => {
		add(root, "card", [10, 200, 300, 100]);
		add(root, "door", [400, 200, 120, 40]);
		add(root, "other", [10, 400, 300, 100]);
		const ledges = measureShown();
		expect(ledges.map(({ x, pile }) => [x, pile.cap])).toEqual([
			[10, 22],
			[400, 10],
		]);
	});

	it("finds ledges added later and drops removed ones", () => {
		const first = add(root, "card", [10, 200, 300, 100]);
		measureShown();
		const wrapper = document.createElement("section");
		const later = add(wrapper, "card", [10, 400, 300, 100]);
		root.append(wrapper);
		onDirty.mockClear();
		browser.mutate(root, { added: [wrapper] });
		expect(onDirty).toHaveBeenCalled();
		expect(measureShown().map(({ y }) => y)).toEqual([200, 400]);

		first.remove();
		browser.mutate(root, { removed: [first] });
		expect(tracker?.measure().map(({ y }) => y)).toEqual([400]);
		expect(tracker?.ledgeOf(later)?.y).toBe(400);
	});

	it("lands below a top border that only makes a gap, and on any other", () => {
		const header = add(root, "header", [10, 200, 300, 50]);
		const card = add(root, "card", [400, 200, 300, 50]);
		for (const element of [header, card])
			Object.defineProperty(element, "clientTop", { value: 16 });
		tracker = trackLedges({
			root,
			rules: [
				...RULES,
				{ selector: ".header", cap: 12, isUnderBorder: true },
			],
			onDirty,
		});
		expect(measureShown().map(({ x, y }) => [x, y])).toEqual([
			[10, 216],
			[400, 200],
		]);
	});

	it("ignores elements outside the root", () => {
		const outside = add(document.body, "card", [10, 200, 300, 100]);
		track();
		browser.mutate(root, { added: [outside] });
		expect(measureShown()).toEqual([]);
		expect(tracker?.ledgeOf(outside)).toBeUndefined();
	});

	it("leaves out a ledge that is off screen, has no size or has left", () => {
		const offScreen = add(root, "card", [10, 200, 300, 100]);
		const empty = add(root, "card", [10, 300, 0, 0]);
		const gone = add(root, "card", [10, 400, 300, 100]);
		expect(measureShown()).toHaveLength(2);
		browser.intersect(offScreen, false);
		gone.remove();
		expect(tracker?.measure()).toEqual([]);
		expect(empty.isConnected).toBe(true);
	});

	it("leaves out a ledge the browser says is hidden", () => {
		const card = add(root, "card", [10, 200, 300, 100]);
		const isVisible = vi.fn(() => false);
		card.checkVisibility = isVisible;
		expect(measureShown()).toEqual([]);
		expect(isVisible).toHaveBeenCalledWith({
			opacityProperty: true,
			visibilityProperty: true,
		});
		isVisible.mockReturnValue(true);
		expect(tracker?.measure()).toHaveLength(1);
	});

	it("keeps a pile across measures and resizes it with its ledge", () => {
		const card = add(root, "card", [10, 200, 300, 100]);
		const [before] = measureShown();
		place(card, [10, 250, 300, 100]);
		const [moved] = tracker?.measure() ?? [];
		expect(moved.pile).toBe(before.pile);
		expect(moved.id).toBe(before.id);
		place(card, [10, 250, 600, 100]);
		const [wider] = tracker?.measure() ?? [];
		expect(wider.pile.heights).toHaveLength(151);
	});

	it("never lets the pile at the bottom of the window slide", () => {
		add(root, "card", [0, 700, 400, innerHeight - 700]);
		add(root, "card", [500, 200, 300, 100]);
		const [bar, card] = measureShown();
		expect(bar.pile.breaksAt).toBe(Infinity);
		expect(card.pile.breaksAt).toBeLessThan(1);
	});

	it("decides again whether a restyled element slides", () => {
		const bar = add(root, "card", [0, 0, 200, innerHeight]);
		const [sidebar] = measureShown();
		expect(sidebar.pile.breaksAt).toBeLessThan(1);

		place(bar, [0, innerHeight - 60, 400, 60]);
		const [bottom] = tracker?.measure() ?? [];
		expect(bottom.pile.breaksAt).toBe(Infinity);
		const field = createSnowField(() => 0.5);
		field.resize(innerWidth, innerHeight);
		field.setLedges([bottom]);
		field.drop({ ...bottom, y: bottom.y - 100 }, [
			{ offset: 100, top: 0, height: 4 },
		]);
		field.step(1, 0);
		expect(Math.max(...bottom.pile.heights)).toBeGreaterThan(0);

		place(bar, [0, 0, 200, innerHeight]);
		expect(tracker?.measure()[0].pile.breaksAt).toBeLessThan(1);
	});

	it("decides again when an element moves to the bottom by itself", () => {
		const card = add(root, "card", [0, 200, 400, 60]);
		measureShown();
		place(card, [0, innerHeight - 60, 400, 60]);
		expect(tracker?.measure()[0].pile.breaksAt).toBe(Infinity);
	});

	it("decides again when an element grows to the bottom in place", () => {
		const card = add(root, "card", [0, 500, 400, 100]);
		measureShown();
		place(card, [0, 500, 400, innerHeight - 500]);
		expect(tracker?.measure()[0].pile.breaksAt).toBe(Infinity);
	});

	it("decides again when the window's size changes", () => {
		add(root, "card", [0, innerHeight - 60, 400, 60]);
		const [before] = measureShown();
		expect(before.pile.breaksAt).toBe(Infinity);
		vi.stubGlobal("innerHeight", innerHeight + 200);
		expect(tracker?.measure()[0].pile.breaksAt).toBeLessThan(1);
	});

	it("keeps a card sliding that a scroll brings to the window's edge", () => {
		const content = scroller();
		const card = add(content, "card", [10, 200, 300, 100]);
		measureShown();
		content.scrollTop = 1;
		content.dispatchEvent(new Event("scroll"));
		place(card, [10, innerHeight - 100, 300, 100]);
		expect(tracker?.measure()[0].pile.breaksAt).toBeLessThan(1);
		expect(tracker?.measure()[0].pile.breaksAt).toBeLessThan(1);
	});

	it("looks for departed elements only after a removal", () => {
		const card = add(root, "card", [10, 200, 300, 100]);
		measureShown();
		const hasWalked = vi.spyOn(root, "contains");
		tracker?.measure();
		expect(hasWalked).not.toHaveBeenCalled();
		const watched = browser.watched();
		card.remove();
		browser.mutate(root, { removed: [card] });
		tracker?.measure();
		expect(browser.watched()).toBeLessThan(watched);
	});

	it("clips to the scrolling ancestors, with headroom until scrolled", () => {
		const content = scroller();
		add(content, "card", [10, 100, 300, 100]);
		const [still] = measureShown();
		expect([still.clipTop, still.clipBottom]).toEqual([78, 600]);
		content.scrollTop = 5;
		content.dispatchEvent(new Event("scroll"));
		expect(tracker?.measure()[0].clipTop).toBe(100);
	});

	it("reports a scroll once it adds up to 30px, for the ledges inside", () => {
		const content = scroller();
		add(content, "card", [10, 200, 300, 100]);
		add(root, "card", [10, 650, 300, 50]);
		measureShown();
		function scrollTo(top: number) {
			content.scrollTop = top;
			content.dispatchEvent(new Event("scroll"));
			tracker?.measure();
			return tracker?.takeScrolls() ?? [];
		}
		expect(scrollTo(20)).toEqual([]);
		const [scroll] = scrollTo(5);
		expect(scroll.distance).toBe(35);
		expect(scroll.ledges.map(({ y }) => y)).toEqual([200]);
		expect(tracker?.takeScrolls()).toEqual([]);
	});

	it("does not count a container as one of its own ledges", () => {
		const content = scroller();
		content.className = "card";
		add(content, "door", [20, 200, 120, 40]);
		measureShown();
		content.scrollTop = 100;
		content.dispatchEvent(new Event("scroll"));
		tracker?.measure();
		const [scroll] = tracker?.takeScrolls() ?? [];
		expect(scroll.ledges.map(({ y }) => y)).toEqual([200]);
	});

	it("reports what may have moved, and whether it keeps moving", () => {
		track();
		for (const [type, isMoving] of [
			["scroll", false],
			["transitionrun", true],
			["animationstart", true],
			["transitionend", false],
			["animationend", false],
		] as const) {
			onDirty.mockClear();
			root.dispatchEvent(new Event(type));
			expect(onDirty).toHaveBeenCalledExactlyOnceWith(isMoving);
		}
		onDirty.mockClear();
		window.dispatchEvent(new Event("resize"));
		browser.resize();
		expect(onDirty).toHaveBeenCalledTimes(2);
	});

	it("stops watching on dispose", () => {
		add(root, "card", [10, 200, 300, 100]);
		measureShown();
		tracker?.dispose();
		onDirty.mockClear();
		root.dispatchEvent(new Event("scroll"));
		window.dispatchEvent(new Event("resize"));
		expect(onDirty).not.toHaveBeenCalled();
		expect(browser.watched()).toBe(0);
	});
});
