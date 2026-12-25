// @vitest-environment happy-dom
import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";

import { boxAt, fakeStage } from "../../engine/testStage.ts";

import { Property } from "./Prop.tsx";

const PROP_BOX = { left: 600, top: 500, width: 170, height: 200 };

function setup() {
	const fake = fakeStage();
	const onPress = vi.fn();
	const { container } = render(() => (
		<Property stage={fake.stage} name="test" onPress={onPress}>
			<span>drawing</span>
		</Property>
	));
	const element = container.querySelector<HTMLElement>('[data-prop="test"]');
	if (!element) throw new Error("the prop did not render");
	boxAt(element, PROP_BOX);
	return { fake, onPress, element };
}

afterEach(() => {
	cleanup();
});

describe("Property", () => {
	it("takes a free press inside its box", () => {
		const { fake, onPress } = setup();

		fake.press(650, 550);

		expect(onPress).toHaveBeenCalledTimes(1);
	});

	it("ignores a free press outside its box", () => {
		const { fake, onPress } = setup();

		fake.press(100, 100);

		expect(onPress).not.toHaveBeenCalled();
	});

	it("does nothing to a press on its own element: a control over it takes that press", () => {
		const { onPress, element } = setup();

		element.click();

		expect(onPress).not.toHaveBeenCalled();
	});

	it("is hidden from screen readers and has no tab stop", () => {
		const { element } = setup();

		expect(element.getAttribute("aria-hidden")).toBe("true");
		expect(element.hasAttribute("tabindex")).toBe(false);
	});
});
