// @vitest-environment happy-dom
import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";

import { fakeStage } from "../../engine/testStage.ts";

import { Clouds } from "./Clouds.tsx";

afterEach(() => {
	cleanup();
});

describe("Clouds", () => {
	it("draws three clouds on a clear sky, with no dimming layer", () => {
		const { container } = render(() => (
			<Clouds stage={fakeStage().stage} />
		));
		expect(container.querySelectorAll("i")).toHaveLength(3);
		expect(container.querySelector("div")).toBeNull();
	});

	it("under cloud, draws the same three clouds inside a dimming layer", () => {
		const { container } = render(() => (
			<Clouds stage={fakeStage().stage} isDark />
		));
		const layer = container.querySelector("div");
		expect(layer).not.toBeNull();
		expect(layer?.querySelectorAll("i")).toHaveLength(3);
	});
});
