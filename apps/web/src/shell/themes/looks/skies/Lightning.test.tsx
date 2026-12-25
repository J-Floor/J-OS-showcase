// @vitest-environment happy-dom
import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";

import { fakeStage, type FakeStage } from "../../engine/testStage.ts";

import { Lightning } from "./Lightning.tsx";
import styles from "./skies.module.scss";

const FRAME_SECONDS = 1 / 60;
const RUN_SECONDS = 600;

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

function flashOf(container: HTMLElement): HTMLElement {
	const flash = container.querySelector("i");
	if (!flash) throw new Error("the lightning draws no flash element");
	return flash;
}

/** Runs frames for `seconds`; returns the moment of each flash, which is when
 *  the flash's class is added. */
function runAndRecordFlashes(
	fake: FakeStage,
	flash: HTMLElement,
	seconds: number
): number[] {
	const add = vi.spyOn(flash.classList, "add");
	const times: number[] = [];
	let elapsed = 0;
	for (let frame = 0; elapsed < seconds; frame += 1) {
		elapsed = frame * FRAME_SECONDS;
		const before = add.mock.calls.length;
		fake.frame(FRAME_SECONDS);
		if (add.mock.calls.length > before) times.push(elapsed);
	}
	return times;
}

describe("Lightning", () => {
	it("flashes first after 4 s, and not before", () => {
		vi.spyOn(Math, "random").mockReturnValue(0.5);
		const fake = fakeStage();
		const { container } = render(() => <Lightning stage={fake.stage} />);
		const add = vi.spyOn(flashOf(container).classList, "add");

		for (let elapsed = 0; elapsed < 3.9; elapsed += FRAME_SECONDS)
			fake.frame(FRAME_SECONDS);
		expect(add).not.toHaveBeenCalled();

		for (let elapsed = 0; elapsed < 0.3; elapsed += FRAME_SECONDS)
			fake.frame(FRAME_SECONDS);
		expect(add).toHaveBeenCalledWith(styles.go);
	});

	it("never flashes less than 8 s apart, over ten minutes at the shortest gap", () => {
		vi.spyOn(Math, "random").mockReturnValue(0);
		const fake = fakeStage();
		const { container } = render(() => <Lightning stage={fake.stage} />);
		const times = runAndRecordFlashes(
			fake,
			flashOf(container),
			RUN_SECONDS
		);
		expect(times.length).toBeGreaterThan(1);
		for (let index = 1; index < times.length; index += 1) {
			const gap = (times[index] ?? 0) - (times[index - 1] ?? 0);
			expect(gap).toBeGreaterThanOrEqual(8 - 2 * FRAME_SECONDS);
		}
	});

	it("peaks at 0.95 on a light sky and 0.45 on a dark one", () => {
		const light = render(() => (
			<Lightning stage={fakeStage({ theme: "light" }).stage} />
		));
		expect(flashOf(light.container).style.getPropertyValue("--peak")).toBe(
			"0.95"
		);
		cleanup();
		const dark = render(() => (
			<Lightning stage={fakeStage({ theme: "dark" }).stage} />
		));
		expect(flashOf(dark.container).style.getPropertyValue("--peak")).toBe(
			"0.45"
		);
	});

	it("is still: no flash, and nothing subscribes to the frame loop", () => {
		vi.spyOn(Math, "random").mockReturnValue(0);
		const fake = fakeStage({ isStill: true });
		const { container } = render(() => <Lightning stage={fake.stage} />);
		expect(fake.subscriptions()).toBe(0);

		const times = runAndRecordFlashes(
			fake,
			flashOf(container),
			RUN_SECONDS
		);
		expect(times).toEqual([]);
		expect(flashOf(container).classList.contains(styles.go)).toBe(false);
	});
});
