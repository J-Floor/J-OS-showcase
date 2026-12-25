// @vitest-environment happy-dom
import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";

import { fakeStage } from "../../engine/testStage.ts";

import { Moon, terminatorPath } from "./Moon.tsx";

afterEach(() => {
	cleanup();
});

const NEW_MOON = new Date(Date.UTC(2000, 0, 6, 18, 14));
const FIRST_QUARTER = new Date(Date.UTC(2000, 0, 6, 18, 14) + 7.38 * 864e5);

describe("terminatorPath", () => {
	it("covers the whole face at a new moon: the bulge is the full radius", () => {
		expect(terminatorPath(0)).toContain("A20.0 20 0 0 ");
	});

	it("is a straight line at a quarter: the bulge is 0", () => {
		expect(terminatorPath(0.25)).toContain("A0.0 20 0 0 ");
	});
});

describe("Moon", () => {
	it("draws the terminator of the phase on the day shown", () => {
		const fake = fakeStage({ now: NEW_MOON });
		const { container } = render(() => <Moon stage={fake.stage} />);
		const shadow = container.querySelector("path[opacity='0.93']");
		expect(shadow?.getAttribute("d")).toBe(terminatorPath(0));
	});

	it("draws a different terminator on a quarter-moon day", () => {
		const fake = fakeStage({ now: FIRST_QUARTER });
		const { container } = render(() => <Moon stage={fake.stage} />);
		const shadow = container.querySelector("path[opacity='0.93']");
		expect(shadow?.getAttribute("d")).not.toBe(terminatorPath(0));
	});

	it("gives each moon its own gradient ids, so two moons do not share one", () => {
		const first = render(() => <Moon stage={fakeStage().stage} />);
		const second = render(() => <Moon stage={fakeStage().stage} />);
		const firstId = first.container.querySelector("radialGradient")?.id;
		const secondId = second.container.querySelector("radialGradient")?.id;
		expect(firstId).toBeTruthy();
		expect(secondId).toBeTruthy();
		expect(firstId).not.toBe(secondId);
	});
});
