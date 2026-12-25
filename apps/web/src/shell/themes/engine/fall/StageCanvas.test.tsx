// @vitest-environment happy-dom
import { PHONE_QUERY, type Theme } from "@j-os/design-system";
import { cleanup, render } from "@solidjs/testing-library";
import { createSignal, type Accessor } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Fall, Spark, Stage } from "../look.ts";

import type { Ledge } from "./landing.ts";
import { fill } from "./pile.ts";
import type { SnowField } from "./snow.ts";
import { StageCanvas } from "./StageCanvas.tsx";
import { fakeBrowser, place, type FakeBrowser } from "./testBrowser.ts";

const spied = vi.hoisted(() => ({
	ledges: [] as Ledge[],
	drop: vi.fn<SnowField["drop"]>(),
	step: vi.fn<SnowField["step"]>(),
}));

vi.mock("./snow.ts", async (importOriginal) => {
	const real = await importOriginal<typeof import("./snow.ts")>();
	return {
		...real,
		createSnowField: (): SnowField => {
			// No flake lands: every change to a pile is the test's own.
			const field = real.createSnowField(() => 0);
			return {
				get flakes() {
					return field.flakes;
				},
				get lumps() {
					return field.lumps;
				},
				resize(width, height) {
					field.resize(width, height);
				},
				setConditions(conditions) {
					field.setConditions(conditions);
				},
				setLedges(ledges) {
					spied.ledges = ledges;
					field.setLedges(ledges);
				},
				step: spied.step,
				drop: spied.drop,
			};
		},
	};
});

const addColorStop = vi.fn();
const context = {
	arc: vi.fn(),
	beginPath: vi.fn(),
	clearRect: vi.fn(),
	clip: vi.fn(),
	closePath: vi.fn(),
	createLinearGradient: vi.fn(() => ({ addColorStop })),
	fill: vi.fn(),
	lineTo: vi.fn(),
	moveTo: vi.fn(),
	rect: vi.fn(),
	restore: vi.fn(),
	save: vi.fn(),
	setTransform: vi.fn(),
	stroke: vi.fn(),
	strokeStyle: "",
	fillRect: vi.fn(),
	quadraticCurveTo: vi.fn(),
	rotate: vi.fn(),
	translate: vi.fn(),
};

/** Snow as the look gives it: white flakes in the dark, pale ones in the light. */
const SNOW: Fall = {
	lands: "pile",
	flake: { light: "#86b0c6", dark: "#fff" },
	shade: { light: "light shade", dark: "dark shade" },
	outline: "light outline",
};

let browser: FakeBrowser;
let root: HTMLElement;
let theme: Accessor<Theme>;
let setTheme: (next: Theme) => void;
let fall: Accessor<Fall | undefined>;
let setFall: (next: Fall | undefined) => void;
/** The stage the harness hands its children. */
let stage: Stage | undefined;
let now = 0;
const reads = new Map<Element, () => DOMRect>();
const media = new Set<string>();
const mediaListeners = new Map<string, (event: { matches: boolean }) => void>();

function add(
	parent: Element,
	className: string,
	box: [number, number, number, number]
): HTMLElement {
	const element = document.createElement("div");
	element.className = className;
	const read = vi.fn(() => new DOMRect(...box));
	element.getBoundingClientRect = read;
	reads.set(element, read);
	parent.append(element);
	return element;
}

function frame(after = 16): void {
	now += after;
	browser.frame(now);
}

function mount() {
	const view = render(() => (
		<StageCanvas
			root={root}
			theme={theme}
			now={() => new Date(0)}
			fall={fall}
			conditions={() => ({ intensity: 1, wind: 8 })}
			landing={{ rules: [{ selector: ".card", cap: 22 }], groundCap: 34 }}
			children={(created) => {
				stage = created;
				return null;
			}}
		/>
	));
	frame();
	browser.show();
	frame();
	return view;
}

/** The ledge at this height, and the height of its snow. */
function ledgeAt(y: number): Ledge {
	const ledge = spied.ledges.find((each) => each.y === y);
	if (!ledge) throw new Error(`no ledge at ${y}`);
	return ledge;
}

function snowAt(y: number): number {
	return ledgeAt(y).pile.heights.reduce((sum, height) => sum + height, 0);
}

beforeEach(() => {
	browser = fakeBrowser();
	now = 0;
	// oxlint-disable-next-line solid-reactivity -- a fresh signal for each test; the stage mounted in it reads it live
	[theme, setTheme] = createSignal<Theme>("dark");
	// oxlint-disable-next-line solid-reactivity -- a fresh signal for each test; the stage mounted in it reads it live
	[fall, setFall] = createSignal<Fall | undefined>(SNOW);
	stage = undefined;
	media.clear();
	vi.stubGlobal("matchMedia", (query: string) => ({
		matches: media.has(query),
		addEventListener: (
			_type: string,
			listener: (event: { matches: boolean }) => void
		) => mediaListeners.set(query, listener),
		removeEventListener: () => mediaListeners.delete(query),
	}));
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
		context as unknown as CanvasRenderingContext2D
	);
	root = document.createElement("div");
	place(root, [0, 0, 1000, 768]);
	document.body.append(root);
});

afterEach(() => {
	cleanup();
	spied.ledges = [];
	mediaListeners.clear();
	document.body.innerHTML = "";
	vi.clearAllMocks();
	vi.unstubAllGlobals();
});

const REDUCED = "(prefers-reduced-motion: reduce)";

describe("StageCanvas", () => {
	it("draws over the window on a hidden canvas, one frame after another", () => {
		const { container } = mount();
		const canvas = container.querySelector("canvas");
		expect(canvas?.getAttribute("aria-hidden")).toBe("true");
		expect(canvas?.width).toBe(innerWidth);
		expect(context.arc).toHaveBeenCalled();
		expect(browser.pendingFrames()).toBe(1);
	});

	it("caps the pixel ratio at 2 and a long frame at 50ms", () => {
		vi.stubGlobal("devicePixelRatio", 3);
		const { container } = mount();
		expect(container.querySelector("canvas")?.width).toBe(innerWidth * 2);
		frame(400);
		expect(spied.step).toHaveBeenLastCalledWith(0.05, now / 1000);
	});

	it("has a ground off phones that never slides, and none on a phone", () => {
		mount();
		expect(ledgeAt(innerHeight).pile.breaksAt).toBe(Infinity);
		expect(ledgeAt(innerHeight).pile.cap).toBe(34);
		cleanup();
		spied.ledges = [];
		media.add(PHONE_QUERY);
		mount();
		expect(spied.ledges).toEqual([]);
	});

	it("does not measure on a clean frame", () => {
		const card = add(root, "card", [10, 200, 300, 100]);
		mount();
		const read = vi.mocked(reads.get(card) ?? vi.fn<() => DOMRect>());
		expect(read).toHaveBeenCalled();
		read.mockClear();
		frame();
		expect(read).not.toHaveBeenCalled();
	});

	it("measures every frame for 600ms once a transition starts", () => {
		const card = add(root, "card", [10, 200, 300, 100]);
		mount();
		const read = vi.mocked(reads.get(card) ?? vi.fn<() => DOMRect>());
		card.dispatchEvent(new Event("transitionrun", { bubbles: true }));
		frame();
		read.mockClear();
		frame(300);
		expect(read).toHaveBeenCalledOnce();
		frame(400);
		expect(read).toHaveBeenCalledOnce();
	});

	it("measures a card that moved with no event within 500ms", () => {
		const card = add(root, "card", [10, 200, 300, 100]);
		mount();
		place(card, [10, 260, 300, 100]);
		frame(400);
		expect(ledgeAt(200).y).toBe(200);
		frame(100);
		expect(ledgeAt(260).y).toBe(260);
	});

	it("adds and removes the ground as the window becomes a phone's", () => {
		mount();
		expect(ledgeAt(innerHeight).pile.cap).toBe(34);
		mediaListeners.get(PHONE_QUERY)?.({ matches: true });
		frame();
		expect(spied.ledges).toEqual([]);
		mediaListeners.get(PHONE_QUERY)?.({ matches: false });
		frame();
		expect(ledgeAt(innerHeight).pile.cap).toBe(34);
	});

	it("empties the full piles when motion comes back", () => {
		media.add(REDUCED);
		add(root, "card", [10, 200, 300, 100]);
		mount();
		expect(snowAt(200)).toBeGreaterThan(0);
		mediaListeners.get(REDUCED)?.({ matches: false });
		frame();
		expect(snowAt(200)).toBe(0);
		mediaListeners.get(REDUCED)?.({ matches: true });
		frame();
		expect(snowAt(200)).toBeGreaterThan(0);
	});

	it("sheds a ledge's snow on a click on its child", () => {
		const card = add(root, "card", [10, 200, 300, 100]);
		add(root, "card", [500, 200, 300, 100]);
		const child = add(card, "label", [20, 220, 50, 20]);
		mount();
		for (const { pile } of spied.ledges) fill(pile);
		const hit = snowAt(200);
		const other = ledgeAt(200).pile;
		const neighbour = spied.ledges.find(
			(each) => each.y === 200 && each.pile !== other
		);
		expect(neighbour).toBeDefined();
		const untouched = neighbour?.pile.heights.slice();
		child.dispatchEvent(new Event("click", { bubbles: true }));
		frame();
		expect(snowAt(200)).toBeCloseTo(hit * 0.06, 0);
		expect(neighbour?.pile.heights).toEqual(untouched);
		expect(spied.drop).toHaveBeenCalledOnce();
		expect(spied.drop.mock.calls[0][1].length).toBeGreaterThan(0);
	});

	it.each([
		[60, 0.1],
		[900, 0.5],
	])(
		"sheds snow inside a container scrolled %ipx, and none outside",
		(distance, share) => {
			const content = add(root, "content", [0, 100, 800, 500]);
			content.style.overflowY = "auto";
			add(content, "card", [10, 200, 300, 100]);
			add(root, "card", [10, 650, 300, 50]);
			mount();
			for (const { pile } of spied.ledges) fill(pile);
			const inside = snowAt(200);
			const outside = snowAt(650);
			content.scrollTop = distance;
			content.dispatchEvent(new Event("scroll"));
			frame();
			expect(snowAt(200)).toBeCloseTo(inside * (1 - share), 0);
			expect(snowAt(650)).toBe(outside);
			expect(spied.drop).toHaveBeenCalledOnce();
		}
	);

	it("outlines the snow in the light theme only, and redraws on a switch", () => {
		media.add(REDUCED);
		setTheme("light");
		add(root, "card", [10, 200, 300, 100]);
		mount();
		expect(context.stroke).toHaveBeenCalled();
		context.stroke.mockClear();
		context.fill.mockClear();
		setTheme("dark");
		frame();
		expect(context.fill).toHaveBeenCalled();
		expect(context.stroke).not.toHaveBeenCalled();
	});

	it("takes its shade and outline colours from the theme", () => {
		media.add(REDUCED);
		setTheme("light");
		add(root, "card", [10, 200, 300, 100]);
		mount();
		expect(context.strokeStyle).toBe("light outline");
		expect(addColorStop).toHaveBeenLastCalledWith(1, "light shade");
		setTheme("dark");
		frame();
		expect(addColorStop).toHaveBeenLastCalledWith(1, "dark shade");
	});

	it("draws full, still piles under reduced motion, with no second frame", () => {
		media.add(REDUCED);
		const content = add(root, "content", [0, 100, 800, 500]);
		content.style.overflowY = "auto";
		const card = add(content, "card", [10, 200, 300, 100]);
		mount();
		expect(browser.pendingFrames()).toBe(0);
		expect(context.arc).not.toHaveBeenCalled();
		expect(context.fill).toHaveBeenCalled();
		const full = snowAt(200);
		expect(full).toBeGreaterThan(0);

		content.scrollTop = 300;
		content.dispatchEvent(new Event("scroll"));
		frame();
		expect(snowAt(200)).toBe(full);
		expect(browser.pendingFrames()).toBe(0);

		card.dispatchEvent(new Event("click", { bubbles: true }));
		frame();
		expect(snowAt(200)).toBeLessThan(full / 2);
		expect(spied.drop).not.toHaveBeenCalled();
		expect(spied.step).not.toHaveBeenCalled();
	});

	it("follows a live change of the motion setting", () => {
		mount();
		expect(browser.pendingFrames()).toBe(1);
		mediaListeners.get(REDUCED)?.({ matches: true });
		frame();
		expect(browser.pendingFrames()).toBe(0);
		mediaListeners.get(REDUCED)?.({ matches: false });
		frame();
		expect(browser.pendingFrames()).toBe(1);
	});

	it("cancels the frame and disconnects on cleanup", () => {
		add(root, "card", [10, 200, 300, 100]);
		const { unmount } = mount();
		expect(browser.watched()).toBeGreaterThan(0);
		unmount();
		expect(browser.pendingFrames()).toBe(0);
		expect(browser.watched()).toBe(0);
	});

	// Under reduced motion no frame is pending, so a heard click would ask for one.
	it("hears no click after cleanup", () => {
		media.add(REDUCED);
		const card = add(root, "card", [10, 200, 300, 100]);
		const { unmount } = mount();
		card.dispatchEvent(new Event("click", { bubbles: true }));
		expect(browser.pendingFrames()).toBe(1);
		frame();
		unmount();
		card.dispatchEvent(new Event("click", { bubbles: true }));
		expect(browser.pendingFrames()).toBe(0);
	});

	it("empties the piles of the old fall when the fall changes", () => {
		add(root, "card", [10, 200, 300, 100]);
		mount();
		for (const { pile } of spied.ledges) fill(pile);
		expect(snowAt(200)).toBeGreaterThan(0);
		setFall({
			lands: "splash",
			colour: { light: "#456f91", dark: "#a9cbe4" },
		});
		frame();
		expect(snowAt(200)).toBe(0);
	});

	it("stops its loop while the document is hidden, and resumes when shown", () => {
		const isHidden = vi
			.spyOn(document, "hidden", "get")
			.mockReturnValue(true);
		mount();
		expect(browser.pendingFrames()).toBe(0);
		isHidden.mockReturnValue(false);
		document.dispatchEvent(new Event("visibilitychange"));
		expect(browser.pendingFrames()).toBe(1);
		isHidden.mockRestore();
	});

	it("runs no loop with no fall and nothing to move", () => {
		setFall(undefined);
		mount();
		expect(browser.pendingFrames()).toBe(0);
	});

	it("runs an onFrame step each frame until it is stopped", () => {
		setFall(undefined);
		mount();
		const step = vi.fn();
		const stop = stage?.onFrame(step);
		expect(browser.pendingFrames()).toBe(1);
		frame(50);
		expect(step).toHaveBeenLastCalledWith(0.05, now / 1000);
		stop?.();
		frame();
		expect(browser.pendingFrames()).toBe(0);
	});

	it("keeps a thrown spark alive for its fade, then the loop stops", () => {
		setFall(undefined);
		mount();
		const spark: Spark = {
			x: 10,
			y: 10,
			velocityX: 0,
			velocityY: 0,
			radius: 1,
			colour: "#ff0000",
			gravity: 0,
			fade: 1,
		};
		stage?.throwSparks([spark]);
		frame(50);
		expect(browser.pendingFrames()).toBe(1);
		for (let index = 0; index < 30; index++) frame(50);
		expect(browser.pendingFrames()).toBe(0);
	});

	it("draws a spark once, where it was put, under reduced motion", () => {
		media.add(REDUCED);
		setFall(undefined);
		mount();
		const spark: Spark = {
			x: 10,
			y: 10,
			velocityX: 100,
			velocityY: 100,
			radius: 1,
			colour: "#ff0000",
			gravity: 100,
			fade: 1,
		};
		stage?.throwSparks([spark]);
		frame(50);
		expect(spark).toMatchObject({ x: 10, y: 10 });
		expect(browser.pendingFrames()).toBe(0);
	});

	it("never steps a subscriber under reduced motion, but says where surfaces are", () => {
		media.add(REDUCED);
		setFall(undefined);
		mount();
		const step = vi.fn();
		const place = vi.fn();
		stage?.onFrame(step);
		const stop = stage?.onSurfaces(place);
		frame(50);
		expect(step).not.toHaveBeenCalled();
		expect(place).toHaveBeenCalledTimes(1);
		stop?.();
		window.dispatchEvent(new Event("resize"));
		frame(50);
		expect(place).toHaveBeenCalledTimes(1);
	});

	it("runs no frames for a look that only follows the surfaces", () => {
		setFall(undefined);
		mount();
		stage?.onSurfaces(() => {});
		frame(50);
		expect(browser.pendingFrames()).toBe(0);
	});

	it("takes a still picture's sparks off when they are cleared", () => {
		media.add(REDUCED);
		setFall(undefined);
		mount();
		const spark: Spark = {
			x: 10,
			y: 10,
			velocityX: 0,
			velocityY: 0,
			radius: 1,
			colour: "#ff0000",
			gravity: 0,
			fade: 0,
		};
		stage?.throwSparks([spark]);
		frame(50);
		stage?.clearSparks();
		expect(browser.pendingFrames()).toBe(1);
	});

	it("leaves a press on what shows a pointer to the app", () => {
		setFall(undefined);
		mount();
		const press = vi.fn();
		stage?.onFreePress(press);
		const card = add(root, "article", [100, 100, 200, 200]);
		card.style.cursor = "pointer";
		card.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		expect(press).not.toHaveBeenCalled();
	});

	it("passes a press on free space, and ignores one on a control", () => {
		setFall(undefined);
		mount();
		const press = vi.fn();
		const stop = stage?.onFreePress(press);
		const free = add(root, "section", [100, 100, 200, 200]);
		const button = document.createElement("button");
		free.append(button);
		const presentation = document.createElement("div");
		presentation.setAttribute("role", "presentation");
		free.append(presentation);
		free.dispatchEvent(
			new MouseEvent("click", { bubbles: true, clientX: 30, clientY: 40 })
		);
		expect(press).toHaveBeenLastCalledWith(30, 40);
		button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		expect(press).toHaveBeenCalledTimes(1);
		presentation.dispatchEvent(
			new MouseEvent("click", { bubbles: true, clientX: 5, clientY: 6 })
		);
		expect(press).toHaveBeenLastCalledWith(5, 6);
		press.mockClear();
		const panel = document.createElement("div");
		panel.setAttribute("role", "tabpanel");
		panel.tabIndex = 0;
		free.append(panel);
		panel.dispatchEvent(
			new MouseEvent("click", { bubbles: true, clientX: 7, clientY: 8 })
		);
		expect(press).toHaveBeenLastCalledWith(7, 8);
		press.mockClear();
		stop?.();
		free.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		expect(press).not.toHaveBeenCalled();
	});

	it("lands rain as splashes on a surface, with no pile", () => {
		add(root, "card", [10, 200, 300, 100]);
		setFall({
			lands: "splash",
			colour: { light: "#456f91", dark: "#a9cbe4" },
		});
		mount();
		for (let index = 0; index < 120; index++) frame();
		expect(context.stroke).toHaveBeenCalled();
		expect(context.arc).toHaveBeenCalled();
		expect(context.createLinearGradient).not.toHaveBeenCalled();
	});

	it("lets litter lie on a surface and fall off it on a click", () => {
		const card = add(root, "card", [0, 200, 1000, 100]);
		setFall({
			lands: "litter",
			shape: "paper",
			colours: ["#e4312b"],
			area: 9000,
		});
		mount();
		for (let index = 0; index < 3000; index++) frame();
		expect(context.fillRect).toHaveBeenCalled();
		context.fillRect.mockClear();
		card.dispatchEvent(new Event("click", { bubbles: true }));
		frame();
		expect(context.fillRect).toHaveBeenCalled();
	});
});
