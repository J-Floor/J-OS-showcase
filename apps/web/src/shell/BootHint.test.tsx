// @vitest-environment happy-dom
import { cleanup, render } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { BootHint } from "./BootHint.tsx";

beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

function renderAt(initial: number) {
	const [progress, setProgress] = createSignal(initial);
	const { container } = render(() => <BootHint progress={progress()} />);
	return { container, setProgress };
}

test("progress clears the text and restarts the wait", () => {
	const { container, setProgress } = renderAt(0.05);
	vi.advanceTimersByTime(1500);
	setProgress(0.25);
	vi.advanceTimersByTime(1999);
	expect(container).toBeEmptyDOMElement();
	vi.advanceTimersByTime(1);
	expect(container).toHaveTextContent("Loading · 25%");
	setProgress(0.45);
	expect(container).toBeEmptyDOMElement();
});

test("the percent never falls", () => {
	const { container, setProgress } = renderAt(0.55);
	setProgress(0.25);
	vi.advanceTimersByTime(2000);
	expect(container).toHaveTextContent("Loading · 55%");
});
