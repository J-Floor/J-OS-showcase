// @vitest-environment happy-dom
import { render } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";

import { fakeStage } from "../../engine/testStage.ts";

import { Bats } from "./Bats.tsx";

function bodies(container: HTMLElement): HTMLElement[] {
	return [...container.querySelectorAll<HTMLElement>('[aria-hidden="true"]')];
}

describe("Bats", () => {
	it("draws four bats, each posed on the stage", () => {
		const fake = fakeStage();
		const { container } = render(() => <Bats stage={fake.stage} />);

		const drawn = bodies(container);
		expect(drawn).toHaveLength(4);
		expect(
			drawn.every((bat) => bat.style.transform.startsWith("translate("))
		).toBe(true);
	});

	it("flies: a frame moves the bats", () => {
		const fake = fakeStage();
		const { container } = render(() => <Bats stage={fake.stage} />);
		const before = bodies(container).map((bat) => bat.style.transform);

		fake.frame(1 / 30);

		const after = bodies(container).map((bat) => bat.style.transform);
		expect(after).not.toEqual(before);
	});

	it("still: one picture, no frame subscription, the bats do not move", () => {
		const fake = fakeStage({ isStill: true });
		const { container } = render(() => <Bats stage={fake.stage} />);
		const before = bodies(container).map((bat) => bat.style.transform);

		fake.frame(1 / 30);

		expect(fake.subscriptions()).toBe(0);
		expect(bodies(container).map((bat) => bat.style.transform)).toEqual(
			before
		);
	});

	it("sets each wing's transform from the pose", () => {
		const fake = fakeStage({ isStill: true });
		const { container } = render(() => <Bats stage={fake.stage} />);

		const wings = [
			...container.querySelectorAll("path.wing, svg g > path"),
		].filter((path) => path.getAttribute("d")?.startsWith("M1.5-3"));
		expect(wings).toHaveLength(8);
		expect(
			wings.every((wing) =>
				wing.getAttribute("transform")?.startsWith("rotate(")
			)
		).toBe(true);
	});
});
