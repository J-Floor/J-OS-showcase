// @vitest-environment happy-dom
import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";

import { boxAt, fakeStage, type FakeStage } from "../../engine/testStage.ts";

import { Boeoegg } from "./Boeoegg.tsx";

const PROP_BOX = { left: 600, top: 400, width: 170, height: 230 };
const ASH_COLOUR = "#2a2a2e";

function setup(options: { isStill?: boolean } = {}) {
	const fake: FakeStage = fakeStage(options);
	const { container } = render(() => <Boeoegg stage={fake.stage} />);
	const figure = container.querySelector<SVGSVGElement>("svg");
	const property = container.querySelector<HTMLElement>(
		'[data-prop="boogg"]'
	);
	if (!figure || !property) throw new Error("the Böögg did not render");
	boxAt(property, PROP_BOX);
	return { fake, figure, property };
}

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe("Boeoegg", () => {
	it("burns with its head on at first", () => {
		vi.spyOn(Math, "random").mockReturnValue(0);
		const { figure } = setup();

		expect(figure.getAttribute("data-state")).toBe("burning");
	});

	it("loses its head after 9 seconds when it was given the least time", () => {
		vi.spyOn(Math, "random").mockReturnValue(0);
		const { fake, figure } = setup();

		fake.frame(8.9);
		expect(figure.getAttribute("data-state")).toBe("burning");
		fake.frame(0.2);
		expect(figure.getAttribute("data-state")).toBe("headless");
	});

	it("keeps its head for 13.9 seconds when it was given the most time", () => {
		vi.spyOn(Math, "random").mockReturnValue(0.999);
		const { fake, figure } = setup();

		fake.frame(13.9);
		expect(figure.getAttribute("data-state")).toBe("burning");
		fake.frame(0.2);
		expect(figure.getAttribute("data-state")).toBe("headless");
	});

	it("throws the ash and sparks of the burst when the head comes off", () => {
		vi.spyOn(Math, "random").mockReturnValue(0);
		const { fake } = setup();
		const before = fake.sparks.length;

		fake.frame(9.5);

		const burst = fake.sparks.slice(before);
		expect(burst.some((spark) => spark.colour === ASH_COLOUR)).toBe(true);
		expect(burst.some((spark) => spark.gravity === 300)).toBe(true);
	});

	it("is lit again by a free press on it, and its head comes back", () => {
		vi.spyOn(Math, "random").mockReturnValue(0);
		const { fake, figure } = setup();
		fake.frame(9.5);
		expect(figure.getAttribute("data-state")).toBe("headless");

		fake.press(650, 500);

		expect(figure.getAttribute("data-state")).toBe("relit");
		fake.frame(0.1);
		expect(figure.getAttribute("data-state")).toBe("burning");
	});

	it("starts a new countdown when pressed while it burns", () => {
		vi.spyOn(Math, "random").mockReturnValue(0.999);
		const { fake, figure } = setup();
		fake.frame(10);

		fake.press(650, 500);
		fake.frame(0.1);
		fake.frame(13);

		expect(figure.getAttribute("data-state")).toBe("burning");
		fake.frame(1);
		expect(figure.getAttribute("data-state")).toBe("headless");
	});

	it("ignores a press outside its box", () => {
		vi.spyOn(Math, "random").mockReturnValue(0);
		const { fake, figure } = setup();
		fake.frame(9.5);

		fake.press(10, 10);

		expect(figure.getAttribute("data-state")).toBe("headless");
	});

	it("is still: one picture, burning, with no frame subscription", () => {
		const { fake, figure } = setup({ isStill: true });

		expect(figure.getAttribute("data-state")).toBe("burning");
		expect(fake.subscriptions()).toBe(0);
	});
});
