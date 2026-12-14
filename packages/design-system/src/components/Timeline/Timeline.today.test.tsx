import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { Timeline, type TimelineEntry } from "./Timeline.tsx";

// The day headers share one module-level clock, started by the first read
// under the fake timers below. The shared worker keeps modules between files,
// so `vitest.setup.ts` resets the clock around every test.

afterEach(cleanup);

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(new Date(2026, 0, 14, 12, 0));
});

afterEach(() => {
	vi.useRealTimers();
});

const entries: TimelineEntry[] = [
	{
		id: "1",
		at: new Date(2026, 0, 14, 9).getTime(),
		kind: "K",
		title: "Earlier today",
	},
];

test("a day header says Yesterday once midnight has passed", () => {
	render(() => <Timeline entries={entries} groupByDay />);
	expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent(
		"Today"
	);

	vi.advanceTimersByTime(12 * 60 * 60_000 + 1000);

	expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent(
		"Yesterday"
	);
});
