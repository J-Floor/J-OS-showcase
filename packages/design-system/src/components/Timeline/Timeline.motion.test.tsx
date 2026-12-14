// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, expect, test, vi } from "vitest";

import {
	fakeViewTransitions,
	installViewTransitions,
	restoreViewTransitions,
	transitionSettled,
} from "../../test/viewTransitionFakes.ts";
import { listGroupName } from "../../utils/viewTransition.ts";

import { Timeline, type TimelineEntry } from "./Timeline.tsx";
import { dayKey } from "./timelineItems.ts";
import { formatDate } from "./TimelineRow.tsx";

/** Nine in the morning, on the Nth day of January 2026. */
function day(offset: number): number {
	return new Date(2026, 0, 10 + offset, 9).getTime();
}

const entries: TimelineEntry[] = [
	{ id: "n1", at: day(2), kind: "K", title: "Newest one" },
	{ id: "n2", at: day(2) - 60_000, kind: "K", title: "Newest two" },
	{ id: "o1", at: day(1), kind: "K", title: "Older one" },
];

/** The header button of the day at `at`, which opens and closes its rows. */
function dayToggle(at: number): HTMLElement {
	return screen.getByRole("button", {
		name: new RegExp(
			formatDate(at).replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")
		),
	});
}

/** zag's accordion acts on a click only once its trigger has focus. */
function press(element: HTMLElement): void {
	element.focus();
	fireEvent.click(element);
}

/** The transition names the rail's lines hold, in page order. */
function lineNames(): string[] {
	return [...document.querySelectorAll<HTMLElement>("ul > li")]
		.map((line) => line.style.getPropertyValue("view-transition-name"))
		.filter(Boolean);
}

/** Records the line names in each snapshot, and the kinds of the transition.
 *  The snapshot is taken after the update settles, so a test waits for it
 *  (`snapshots`) before it reads. */
function recordSnapshots() {
	const snapshots: {
		old: string[];
		new: string[];
		kinds?: string | undefined;
	}[] = [];
	let old: string[] = [];
	const start = fakeViewTransitions({
		onStart: () => {
			old = lineNames();
		},
		onSnapshot: () => {
			snapshots.push({
				old,
				new: lineNames(),
				kinds: document.documentElement.dataset.vt,
			});
		},
	});
	return { start, snapshots };
}

function renderDays() {
	return render(() => (
		<Timeline entries={entries} groupByDay collapsibleDays />
	));
}

afterEach(() => {
	restoreViewTransitions();
	vi.restoreAllMocks();
});

test("collapsing a day runs inside a view transition that names its header and rows", async () => {
	const { start, snapshots } = recordSnapshots();
	renderDays();

	press(dayToggle(day(2)));
	await transitionSettled();
	await vi.waitFor(() => {
		expect(snapshots).toHaveLength(1);
	});
	const seen = snapshots[0];

	expect(start).toHaveBeenCalledTimes(1);
	expect(seen.old).toContain(`jf-list-row-n1`);
	expect(seen.old).toContain(`jf-list-row-n2`);
	expect(seen.new).not.toContain(`jf-list-row-n1`);
	expect(seen.old).toContain(listGroupName(dayKey(day(2))));
	expect(seen.new).toContain(listGroupName(dayKey(day(2))));
	expect(seen.kinds?.split(" ")).toContain("list-collapse");
	expect(screen.queryByText("Newest one")).not.toBeInTheDocument();
	expect(lineNames()).toEqual([]);
});

test("expanding a day names its rows in the new snapshot only", async () => {
	const { start, snapshots } = recordSnapshots();
	renderDays();
	press(dayToggle(day(2)));
	await vi.waitFor(() => {
		expect(snapshots).toHaveLength(1);
	});

	press(dayToggle(day(2)));
	await vi.waitFor(() => {
		expect(snapshots).toHaveLength(2);
	});
	const seen = snapshots[1];

	expect(start).toHaveBeenCalledTimes(2);
	expect(seen.old).not.toContain("jf-list-row-n1");
	expect(seen.new).toContain("jf-list-row-n1");
	expect(seen.kinds?.split(" ")).toContain("list-expand");
	expect(lineNames()).toEqual([]);
});

test("under reduced motion the toggle is immediate and starts no transition", async () => {
	const start = vi.fn();
	installViewTransitions(start, { reducedMotion: true });
	renderDays();

	press(dayToggle(day(2)));

	await waitFor(() => {
		expect(screen.queryByText("Newest one")).not.toBeInTheDocument();
	});
	expect(start).not.toHaveBeenCalled();
	expect(lineNames()).toEqual([]);
});

test("without the View Transitions API the toggle is immediate", async () => {
	renderDays();

	press(dayToggle(day(2)));

	await waitFor(() => {
		expect(screen.queryByText("Newest one")).not.toBeInTheDocument();
	});
	expect(screen.getByText("Older one")).toBeInTheDocument();
});
