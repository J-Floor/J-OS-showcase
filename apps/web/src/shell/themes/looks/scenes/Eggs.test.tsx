// @vitest-environment happy-dom
import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";

import {
	boxAt,
	fakeStage,
	surfaceAt,
	type FakeStage,
} from "../../engine/testStage.ts";

import { Eggs } from "./Eggs.tsx";

const CARD = { x: 100, y: 200, width: 400 };

function setup(options: { isStill?: boolean } = {}) {
	const fake: FakeStage = fakeStage(options);
	fake.setSurfaces([surfaceAt(1, CARD)]);
	const { container } = render(() => <Eggs stage={fake.stage} />);
	const eggs = [...container.querySelectorAll<HTMLElement>("[aria-hidden]")];
	return { fake, eggs };
}

/** Puts every egg on screen where its style says, so a press can find it. */
function boxEggs(eggs: HTMLElement[]): void {
	for (const egg of eggs) {
		boxAt(egg, {
			left: Number.parseFloat(egg.style.left),
			top: Number.parseFloat(egg.style.top),
			width: 26,
			height: 44,
		});
	}
}

afterEach(() => {
	cleanup();
});

describe("Eggs", () => {
	it("stands five eggs on a card, above its top edge", () => {
		const { eggs } = setup();

		expect(eggs).toHaveLength(5);
		expect(Number.parseFloat(eggs[0]?.style.top ?? "")).toBe(200 - 41);
		expect(Number.parseFloat(eggs[0]?.style.left ?? "")).toBeCloseTo(
			100 + 400 * 0.72
		);
	});

	it("stands no egg when there is no card", () => {
		const fake = fakeStage();
		const { container } = render(() => <Eggs stage={fake.stage} />);

		const visible = [
			...container.querySelectorAll<HTMLElement>("[aria-hidden]"),
		].filter((egg) => !egg.hidden);
		expect(visible).toHaveLength(0);
	});

	it("cracks an egg on a free press inside it, and it stays cracked", () => {
		const { fake, eggs } = setup();
		boxEggs(eggs);

		fake.press(
			Number.parseFloat(eggs[2]?.style.left ?? "") + 5,
			Number.parseFloat(eggs[2]?.style.top ?? "") + 5
		);

		expect(eggs[2]?.hasAttribute("data-cracked")).toBe(true);
		expect(eggs[0]?.hasAttribute("data-cracked")).toBe(false);
	});

	it("stays cracked while the page scrolls, and moves with its card", () => {
		const { fake, eggs } = setup();
		boxEggs(eggs);
		const egg = eggs.at(0);
		if (!egg) throw new Error("no egg");
		fake.press(
			Number.parseFloat(egg.style.left) + 5,
			Number.parseFloat(egg.style.top) + 5
		);

		fake.setSurfaces([surfaceAt(1, { x: 100, y: 120, width: 400 })]);
		fake.frame(1 / 60);

		expect(egg.hasAttribute("data-cracked")).toBe(true);
		expect(Number.parseFloat(egg.style.top)).toBe(120 - 41);
	});

	it("hides an egg whose card is scrolled out of its clip", () => {
		const { fake, eggs } = setup();

		fake.setSurfaces([
			surfaceAt(1, { x: 100, y: 900, width: 400 }, { clipBottom: 600 }),
		]);
		fake.frame(1 / 60);

		expect(eggs[0]?.hidden).toBe(true);
	});

	it("ignores a press outside every egg", () => {
		const { fake, eggs } = setup();
		boxEggs(eggs);

		fake.press(1, 1);

		expect(eggs.some((egg) => egg.hasAttribute("data-cracked"))).toBe(
			false
		);
	});

	it("cracks by press when still, and follows its card on a redraw", () => {
		const { fake, eggs } = setup({ isStill: true });
		const first = eggs.at(0);
		const second = eggs.at(1);
		if (!first || !second) throw new Error("no eggs");
		fake.setSurfaces([surfaceAt(1, { x: 100, y: 200, width: 100 })]);
		expect(first.style.top).toBe("159px");
		fake.setSurfaces([surfaceAt(1, { x: 100, y: 300, width: 100 })]);
		expect(first.style.top).toBe("259px");
		boxAt(second, { left: 10, top: 10, width: 26, height: 44 });
		fake.press(20, 20);
		expect(second.hasAttribute("data-cracked")).toBe(true);
	});
});
