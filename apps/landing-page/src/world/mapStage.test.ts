import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { mapLabels, zurichCity } from "./cities.ts";
import { createMapRenderer } from "./mapRenderer.ts";
import { createMapStage, tiersOf, worldOfTiers } from "./mapStage.ts";
import { fullTimeline, progressAtWorld } from "./timeline.ts";

vi.mock("./mapRenderer.ts", () => ({ createMapRenderer: vi.fn() }));

const renderer = {
	fit: vi.fn(() => ({ width: 800, height: 600 })),
	draw: vi.fn(),
	dispose: vi.fn(),
};
let see: (isVisible: boolean) => void;
let frames: Map<number, (time: number) => void>;

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(createMapRenderer).mockReturnValue(renderer);
	vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
		new DOMRect(0, 0, 800, 600)
	);
	frames = new Map();
	let last = 0;
	vi.stubGlobal("requestAnimationFrame", (run: (time: number) => void) => {
		last += 1;
		frames.set(last, run);
		return last;
	});
	vi.stubGlobal("cancelAnimationFrame", (id: number) => {
		frames.delete(id);
	});
	vi.stubGlobal(
		"IntersectionObserver",
		class {
			constructor(notify: (entries: object[]) => void) {
				see = (isIntersecting) => {
					notify([{ isIntersecting }]);
				};
			}
			observe() {}
			disconnect() {}
		}
	);
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function nextFrame() {
	const due = [...frames.values()];
	frames.clear();
	for (const run of due) run(performance.now());
}

function setUp(hasSlot = true) {
	const track = document.createElement("div");
	if (hasSlot) track.innerHTML = "<div data-map-slot></div>";
	const anchor = document.createElement("div");
	// The Europe map is drawn larger than the screen; the world map fits in it.
	anchor.getBoundingClientRect = () => new DOMRect(-100, -300, 1000, 1200);
	const labels = document.createElement("div");
	labels.innerHTML = mapLabels.map(() => "<span></span>").join("");
	const stage = createMapStage({
		track,
		canvas: document.createElement("canvas"),
		anchor,
		labels,
		timeline: () => fullTimeline,
	});
	return { track, labels, stage };
}

function progressAtTiers(tiers: number) {
	return progressAtWorld(worldOfTiers(tiers));
}

it.each([0, 0.5, 1])(
	"finds the world scroll that has the tiers at %s",
	(tiers) => {
		expect(tiersOf(worldOfTiers(tiers))).toBeCloseTo(tiers);
	}
);

it("draws every frame while it is on screen, and stops off screen", () => {
	setUp();
	nextFrame();
	expect(renderer.draw).not.toHaveBeenCalled();
	see(true);
	nextFrame();
	nextFrame();
	expect(renderer.draw).toHaveBeenCalledTimes(2);
	see(false);
	nextFrame();
	expect(renderer.draw).toHaveBeenCalledTimes(2);
});

it("draws a scroll at once, and not a second time in the same frame", () => {
	const { stage } = setUp();
	stage.update(0.1);
	expect(renderer.draw).not.toHaveBeenCalled();
	see(true);
	stage.update(0.2);
	nextFrame();
	expect(renderer.draw).toHaveBeenCalledOnce();
	nextFrame();
	expect(renderer.draw).toHaveBeenCalledTimes(2);
});

it("shows Zurich's name on the Europe map and none on the world map", () => {
	const { labels, stage } = setUp();
	const zurich = mapLabels.findIndex(({ name }) => name === zurichCity.name);
	const label = labels.children[zurich] as HTMLElement;
	see(true);
	stage.update(0);
	expect(Number(label.style.getPropertyValue("--show"))).toBe(1);
	expect(label.style.getPropertyValue("--x")).toMatch(/px$/u);
	stage.update(1);
	expect(Number(label.style.getPropertyValue("--show"))).toBe(0);
});

it("tells the page which tier is up, and takes it back before the world", () => {
	const { track, stage } = setUp();
	stage.update(progressAtTiers(0.3));
	expect(track.dataset.tiers).toBe("sponsors");
	expect(Number(track.style.getPropertyValue("--tiers"))).toBeCloseTo(0.3);
	stage.update(progressAtTiers(0.9));
	expect(track.dataset.tiers).toBe("event-partners");
	stage.update(0);
	expect(track.dataset.tiers).toBeUndefined();
	expect(track.style.getPropertyValue("--tiers")).toBe("");
});

it("fits the canvas again on a resize, once it has one", () => {
	const { stage } = setUp();
	stage.resize();
	expect(renderer.fit).not.toHaveBeenCalled();
	see(true);
	nextFrame();
	stage.resize();
	expect(renderer.fit).toHaveBeenCalledTimes(2);
});

it("leaves nothing behind", () => {
	const { track, stage } = setUp();
	see(true);
	stage.update(progressAtTiers(1));
	stage.dispose();
	expect(renderer.dispose).toHaveBeenCalledOnce();
	expect(frames.size).toBe(0);
	expect(track.dataset.tiers).toBeUndefined();
});

it("draws nothing without WebGL, and asks for it only once", () => {
	vi.mocked(createMapRenderer).mockReturnValue(null);
	const { stage } = setUp();
	see(true);
	nextFrame();
	stage.update(0.5);
	expect(createMapRenderer).toHaveBeenCalledOnce();
	expect(renderer.draw).not.toHaveBeenCalled();
});

it("draws nothing when the page has no place for the map", () => {
	setUp(false);
	see(true);
	nextFrame();
	expect(renderer.draw).not.toHaveBeenCalled();
});
