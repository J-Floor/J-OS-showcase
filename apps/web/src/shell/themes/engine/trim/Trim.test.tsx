// @vitest-environment happy-dom
import { cleanup, render } from "@solidjs/testing-library";
import { type Accessor, createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Bulb } from "../../looks/trims/Bulb.tsx";
import type { Trim as TrimLook } from "../look.ts";

import { Trim } from "./Trim.tsx";

type Frame = (now: number) => void;

/** Frames the test runs by hand, so the swing is the test's to step. */
let frames: Frame[] = [];

const TONES = [
	"var(--tone-a)",
	"var(--tone-b)",
	"var(--tone-c)",
	"var(--tone-d)",
];

const TRIM: TrimLook = { hanging: Bulb, tones: TONES };

function runFrame(now: number): void {
	const due = frames;
	frames = [];
	for (const frame of due) frame(now);
}

/** Runs frames every 16 ms for `milliseconds`, from `start`. */
function runFor(start: number, milliseconds: number): number {
	let now = start;
	for (let elapsed = 0; elapsed <= milliseconds; elapsed += 16) {
		now = start + elapsed;
		runFrame(now);
	}
	return now;
}

/** The angle, in degrees, each drawing turns through. */
function bulbAngles(container: HTMLElement): number[] {
	return [...container.querySelectorAll("g")].map((group) => {
		const transform = group.getAttribute("transform") ?? "";
		const match = /rotate\((-?[\d.]+)/.exec(transform);
		return match ? Number(match[1]) : 0;
	});
}

/** Where each drawing's hook sits, in the swag's own coordinates. */
function hookPoints(container: HTMLElement): { x: number; y: number }[] {
	return [...container.querySelectorAll("g")].map((group) => {
		const transform = group.getAttribute("transform") ?? "";
		const match = /translate\((-?[\d.]+) (-?[\d.]+)\)/.exec(transform);
		return { x: Number(match?.[1]), y: Number(match?.[2]) };
	});
}

/** The tone each bulb is drawn in. */
function fillsOf(container: HTMLElement): (string | undefined)[] {
	return [...container.querySelectorAll("circle")].map((circle) => {
		const style = circle.getAttribute("style") ?? "";
		return /--tone: ([^;]+)/.exec(style)?.[1];
	});
}

function swung(container: HTMLElement): boolean {
	return bulbAngles(container).some((degrees) => degrees !== 0);
}

type Scroller = {
	scrollTop: number;
	scrollHeight: number;
	clientHeight: number;
};

/** Gives an element the scroll numbers a browser would report. */
function shape(element: HTMLElement, scroller: Scroller): void {
	for (const [name, value] of Object.entries(scroller)) {
		Object.defineProperty(element, name, {
			value,
			configurable: true,
			writable: true,
		});
	}
}

/** Scrolls an element to `top`, and sends the scroll event it causes. */
function scrollTo(element: HTMLElement, top: number): void {
	Object.defineProperty(element, "scrollTop", {
		value: top,
		configurable: true,
		writable: true,
	});
	element.dispatchEvent(new Event("scroll"));
}

function wheel(target: HTMLElement, deltaY: number): void {
	target.dispatchEvent(
		Object.assign(new Event("wheel", { bubbles: true }), { deltaY })
	);
}

function touch(target: HTMLElement, type: string, x: number, y: number): void {
	const point = { clientX: x, clientY: y };
	target.dispatchEvent(
		Object.assign(new Event(type, { bubbles: true }), {
			touches: { item: (index: number) => (index === 0 ? point : null) },
		})
	);
}

let host: HTMLElement;

/** A wind that never stops. */
function steadyWind(): boolean {
	return true;
}

function mountLights(isWindy: Accessor<boolean> = () => false): {
	container: HTMLElement;
	page: HTMLElement;
} {
	host = document.createElement("div");
	const page = document.createElement("div");
	host.append(page);
	document.body.append(host);
	render(() => <Trim root={() => host} trim={TRIM} isWindy={isWindy} />, {
		container: host,
	});
	return { container: host, page };
}

function reduceMotion(isReduced: boolean): void {
	vi.stubGlobal("matchMedia", (query: string) => ({
		matches: isReduced && query.includes("reduce"),
		addEventListener() {},
		removeEventListener() {},
	}));
}

beforeEach(() => {
	frames = [];
	vi.stubGlobal("requestAnimationFrame", (frame: Frame) => {
		frames.push(frame);
		return frames.length;
	});
	vi.stubGlobal("cancelAnimationFrame", () => {});
	vi.spyOn(Math, "random").mockReturnValue(0.5);
	reduceMotion(false);
});

afterEach(() => {
	cleanup();
	host.remove();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("Trim", () => {
	it("draws the garland as bulbs", () => {
		const { container } = mountLights();
		expect(container.querySelectorAll("circle").length).toBeGreaterThan(0);
	});

	it("hangs each drawing at the three hooks of its swag", () => {
		const { container } = mountLights();
		const first = hookPoints(container).slice(0, 3);
		const expected = [
			{ x: 17.2, y: 9.08 },
			{ x: 43, y: 12.5 },
			{ x: 68.8, y: 9.08 },
		];
		expected.forEach((point, index) => {
			expect(first[index]?.x).toBeCloseTo(point.x, 1);
			expect(first[index]?.y).toBeCloseTo(point.y, 1);
		});
	});

	it("tones the drawings in turn, carrying on from one swag to the next", () => {
		const { container } = mountLights();
		const fills = fillsOf(container).slice(0, 12);
		expect(fills).toEqual(
			Array.from({ length: 12 }, (_, drawing) => TONES[drawing % 4])
		);
	});

	it("swings on a scroll inside a nested container", () => {
		const { container, page } = mountLights();
		scrollTo(page, 0);
		scrollTo(page, 60);
		runFor(0, 500);
		expect(swung(container)).toBe(true);
	});

	it("takes the first scroll of an already scrolled container as no travel", () => {
		const { container, page } = mountLights();
		scrollTo(page, 300);
		runFor(0, 500);
		expect(swung(container)).toBe(false);
	});

	it("swings on a wheel turn over a page that cannot scroll", () => {
		const { container } = mountLights();
		wheel(host, 60);
		runFor(0, 500);
		expect(swung(container)).toBe(true);
	});

	it("kicks from a wheel turn at the end of a scroller", () => {
		const { container, page } = mountLights();
		shape(page, { scrollTop: 200, scrollHeight: 500, clientHeight: 300 });
		wheel(page, 60);
		runFor(0, 500);
		expect(swung(container)).toBe(true);
	});

	it("leaves a wheel turn that can scroll to the scroll it causes, one kick in total", () => {
		const scrolled = mountLights();
		shape(scrolled.page, {
			scrollTop: 0,
			scrollHeight: 500,
			clientHeight: 300,
		});
		scrolled.page.style.overflowY = "auto";
		scrollTo(scrolled.page, 0);
		scrollTo(scrolled.page, 60);
		runFor(0, 500);
		const onlyScrolled = bulbAngles(scrolled.container);
		cleanup();
		host.remove();

		const turned = mountLights();
		shape(turned.page, {
			scrollTop: 0,
			scrollHeight: 500,
			clientHeight: 300,
		});
		turned.page.style.overflowY = "auto";
		scrollTo(turned.page, 0);
		wheel(turned.page, 60);
		runFor(0, 48);
		expect(swung(turned.container)).toBe(false);
		scrollTo(turned.page, 60);
		runFor(100, 500);
		expect(bulbAngles(turned.container)).toEqual(onlyScrolled);
	});

	it("kicks from a wheel turn over a box that overflows but cannot scroll", () => {
		const { container, page } = mountLights();
		shape(page, { scrollTop: 0, scrollHeight: 301, clientHeight: 300 });
		wheel(page, 60);
		runFor(0, 500);
		expect(swung(container)).toBe(true);
	});

	it.each(["auto", "scroll"])(
		"gives the first scroll after a wheel its distance, under overflow %s",
		(overflow) => {
			const { container, page } = mountLights();
			page.style.overflowY = overflow;
			shape(page, {
				scrollTop: 100,
				scrollHeight: 500,
				clientHeight: 300,
			});
			wheel(page, 60);
			scrollTo(page, 160);
			runFor(0, 500);
			expect(swung(container)).toBe(true);
		}
	);

	it("gives the first scroll after a touch its distance", () => {
		const { container, page } = mountLights();
		page.style.overflowY = "auto";
		shape(page, { scrollTop: 100, scrollHeight: 500, clientHeight: 300 });
		touch(page, "touchstart", 100, 300);
		scrollTo(page, 160);
		runFor(0, 500);
		expect(swung(container)).toBe(true);
	});

	it("adds the travel of several scroll events in one frame", () => {
		const once = mountLights();
		scrollTo(once.page, 0);
		scrollTo(once.page, 60);
		runFor(0, 500);
		const onceAngles = bulbAngles(once.container);
		cleanup();
		host.remove();

		const twice = mountLights();
		scrollTo(twice.page, 0);
		scrollTo(twice.page, 30);
		scrollTo(twice.page, 60);
		runFor(0, 500);
		expect(bulbAngles(twice.container)).toEqual(onceAngles);
	});

	it("swings on a vertical touch drag", () => {
		const { container } = mountLights();
		touch(host, "touchstart", 100, 300);
		touch(host, "touchmove", 100, 200);
		runFor(0, 500);
		expect(swung(container)).toBe(true);
	});

	it("does not swing on a horizontal touch drag", () => {
		const { container } = mountLights();
		touch(host, "touchstart", 100, 300);
		touch(host, "touchmove", 300, 310);
		runFor(0, 500);
		expect(swung(container)).toBe(false);
	});

	it("gusts with no scroll while it is windy", () => {
		vi.spyOn(Math, "random").mockReturnValue(0);
		const { container } = mountLights(steadyWind);
		runFor(0, 500);
		expect(swung(container)).toBe(true);
	});

	it("stays still with no scroll and no wind", () => {
		vi.spyOn(Math, "random").mockReturnValue(0);
		const { container } = mountLights();
		runFor(0, 500);
		expect(swung(container)).toBe(false);
	});

	it("does not gust with reduced motion", () => {
		vi.spyOn(Math, "random").mockReturnValue(0);
		reduceMotion(true);
		const { container } = mountLights(steadyWind);
		runFor(0, 500);
		expect(swung(container)).toBe(false);
	});

	it("does not swing with reduced motion", () => {
		reduceMotion(true);
		const { container, page } = mountLights();
		scrollTo(page, 0);
		scrollTo(page, 60);
		wheel(host, 60);
		runFor(0, 500);
		expect(swung(container)).toBe(false);
	});

	it("stops its frames once every swag is at rest", () => {
		mountLights();
		scrollTo(host, 0);
		scrollTo(host, 60);
		const last = runFor(0, 30_000);
		runFrame(last + 16);
		expect(frames).toHaveLength(0);
	});

	it("stops its frames once the wind ends and the swags rest", () => {
		vi.spyOn(Math, "random").mockReturnValue(0);
		const [isWindy, setWindy] = createSignal(true);
		// oxlint-disable-next-line solid-reactivity -- the test stops the wind with setWindy after mounting; the trim reads it live
		mountLights(isWindy);
		runFor(0, 500);
		setWindy(false);
		const last = runFor(500, 30_000);
		runFrame(last + 16);
		expect(frames).toHaveLength(0);
	});
});
