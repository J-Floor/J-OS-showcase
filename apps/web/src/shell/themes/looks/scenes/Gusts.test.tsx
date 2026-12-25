// @vitest-environment happy-dom
import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";

import { fakeStage } from "../../engine/testStage.ts";

import { Gusts } from "./Gusts.tsx";

const FRAME_SECONDS = 1 / 60;
const NO_PATH = "M-9-9";

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

function paths(container: HTMLElement): SVGPathElement[] {
	return [...container.querySelectorAll("path")];
}

describe("Gusts", () => {
	it("moves: each frame redraws the gusts' lines", () => {
		vi.spyOn(Math, "random").mockReturnValue(0.5);
		const fake = fakeStage();
		const { container } = render(() => <Gusts stage={fake.stage} />);
		expect(paths(container)[0]?.getAttribute("d")).toBeNull();

		fake.frame(FRAME_SECONDS);
		const first = paths(container).map((path) => path.getAttribute("d"));
		for (let frame = 0; frame < 30; frame += 1) fake.frame(FRAME_SECONDS);
		const later = paths(container).map((path) => path.getAttribute("d"));

		expect(first.every((line) => line !== null)).toBe(true);
		expect(later).not.toEqual(first);
	});

	it("is still: one settled picture, and nothing subscribes to the frame loop", () => {
		vi.spyOn(Math, "random").mockReturnValue(0.5);
		const fake = fakeStage({ isStill: true });
		const { container } = render(() => <Gusts stage={fake.stage} />);

		expect(fake.subscriptions()).toBe(0);
		const settled = paths(container).map((path) => path.getAttribute("d"));
		expect(settled.every((line) => line !== null && line !== NO_PATH)).toBe(
			true
		);

		fake.frame(FRAME_SECONDS);
		const after = paths(container).map((path) => path.getAttribute("d"));
		expect(after).toEqual(settled);
	});

	it("stops stepping once it is unmounted", () => {
		const fake = fakeStage();
		render(() => <Gusts stage={fake.stage} />);
		expect(fake.active()).toBe(1);
		cleanup();
		expect(fake.active()).toBe(0);
	});
});
