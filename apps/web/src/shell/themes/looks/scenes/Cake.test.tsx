// @vitest-environment happy-dom
import { render } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";

import { boxAt, fakeStage } from "../../engine/testStage.ts";

import { Cake } from "./Cake.tsx";

const PROP_BOX = { left: 600, top: 400, width: 170, height: 150 };

function setup(options: { now?: Date; isStill?: boolean } = {}) {
	const fake = fakeStage(options);
	const { container } = render(() => <Cake stage={fake.stage} />);
	const property = container.querySelector<HTMLElement>('[data-prop="cake"]');
	if (!property) throw new Error("the cake did not render");
	boxAt(property, PROP_BOX);
	const cake: HTMLElement = property;
	function label(): string {
		return container.querySelector("text")?.textContent ?? "";
	}
	function state(): string | null | undefined {
		return cake.querySelector("svg")?.getAttribute("data-state");
	}
	return { fake, label, state, container };
}

describe("Cake", () => {
	it("says 1 year on the first anniversary", () => {
		const { label } = setup({ now: new Date("2027-04-16T12:00:00Z") });

		expect(label()).toBe("1 year");
	});

	it("says the years after the first", () => {
		const { label } = setup({ now: new Date("2030-04-16T12:00:00Z") });

		expect(label()).toBe("4 years");
	});

	it("blows its candles out on a free press, and lights them on the next", () => {
		const { fake, state } = setup();
		expect(state()).toBe("lit");

		fake.press(650, 450);
		expect(state()).toBe("out");

		fake.press(650, 450);
		expect(state()).toBe("lit");
	});

	it("ignores a press outside it", () => {
		const { fake, state } = setup();

		fake.press(10, 10);

		expect(state()).toBe("lit");
	});

	it("has three balloons that stop rising when still", () => {
		const { container } = setup({ isStill: true });

		const balloons = [
			...container.querySelectorAll<HTMLElement>("[data-still]"),
		];
		expect(balloons).toHaveLength(3);
	});
});
