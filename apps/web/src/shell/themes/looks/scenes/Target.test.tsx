// @vitest-environment happy-dom
import { render } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";

import { boxAt, fakeStage } from "../../engine/testStage.ts";

import { Target } from "./Target.tsx";

const PROP_BOX = { left: 600, top: 400, width: 170, height: 210 };

function setup() {
	const fake = fakeStage();
	const { container } = render(() => <Target stage={fake.stage} />);
	const property = container.querySelector<HTMLElement>(
		'[data-prop="target"]'
	);
	if (!property) throw new Error("the target did not render");
	boxAt(property, PROP_BOX);
	function holes(): number {
		return container.querySelectorAll('[data-part="holes"] circle').length;
	}
	return { fake, property, holes };
}

describe("Target", () => {
	it("shoots a hole on a free press inside it", () => {
		const { fake, holes } = setup();

		fake.press(650, 450);

		expect(holes()).toBe(1);
	});

	it("does nothing on a free press outside it", () => {
		const { fake, holes } = setup();

		fake.press(10, 10);

		expect(holes()).toBe(0);
	});

	it("does nothing to the target on a press on its own element", () => {
		const { property, holes } = setup();

		property.click();

		expect(holes()).toBe(0);
	});

	it("keeps the last eight holes", () => {
		const { fake, holes } = setup();

		for (let shot = 0; shot < 11; shot += 1) fake.press(650, 450);

		expect(holes()).toBe(8);
	});
});
