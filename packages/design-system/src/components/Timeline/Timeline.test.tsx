import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import { createSignal, Show } from "solid-js";
import { afterEach, describe, expect, test, vi } from "vitest";

afterEach(cleanup);

import {
	Timeline,
	type TimelineEntry,
	type TimelineProps,
} from "./Timeline.tsx";
import { dayKey } from "./timelineItems.ts";
import { formatDate } from "./TimelineRow.tsx";

const entries: TimelineEntry[] = [
	{ id: "1", at: 1_700_000_000_000, kind: "Transitions", title: "Applied" },
	{
		id: "2",
		at: 1_800_000_000_000,
		kind: "Transitions",
		title: "Marked as reviewed",
		actor: "Marc",
	},
	{
		id: "3",
		at: 1_750_000_000_000,
		kind: "Field edits",
		title: "Notes changed",
		muted: true,
	},
	{
		id: "4",
		at: 1_760_000_000_000,
		kind: "Emails",
		title: "Email sent: approval",
	},
];

test("renders newest first", () => {
	render(() => <Timeline entries={entries} />);
	const titles = screen.getAllByRole("listitem").map((li) => li.textContent);
	expect(titles[0]).toContain("Marked as reviewed");
	expect(titles[1]).toContain("Email sent: approval");
});

test("shows the actor when there is one", () => {
	render(() => <Timeline entries={entries} />);
	expect(screen.getByText(/Marc/)).toBeInTheDocument();
});

test("offers one filter toggle per kind present", () => {
	render(() => <Timeline entries={entries} />);
	for (const kind of ["Transitions", "Field edits", "Emails"]) {
		expect(
			screen.getByRole("button", { name: new RegExp(kind) })
		).toBeInTheDocument();
	}
});

test("starts with muted kinds filtered out, and the toggle brings them back", async () => {
	render(() => <Timeline entries={entries} />);
	expect(screen.queryByText("Notes changed")).toBeNull();

	fireEvent.click(screen.getByRole("button", { name: /Field edits/ }));
	expect(await screen.findByText("Notes changed")).toBeInTheDocument();
});

test("a kind can be filtered OUT, which one boolean could never do", async () => {
	render(() => <Timeline entries={entries} />);
	expect(screen.getByText("Email sent: approval")).toBeInTheDocument();

	fireEvent.click(screen.getByRole("button", { name: /Emails/ }));
	await waitFor(() => {
		expect(screen.queryByText("Email sent: approval")).toBeNull();
	});
	// Turning one kind off leaves the others alone.
	expect(screen.getByText("Marked as reviewed")).toBeInTheDocument();
});

test("collapseMuted={false} shows every kind immediately", () => {
	render(() => <Timeline entries={entries} collapseMuted={false} />);
	expect(screen.getByText("Notes changed")).toBeInTheDocument();
});

test("offers no filter bar for a single kind", () => {
	render(() => <Timeline entries={[entries[0], entries[1]]} />);
	expect(screen.queryByRole("button")).toBeNull();
});

test("toggling a kind back off hides it again", async () => {
	render(() => <Timeline entries={entries} />);

	const toggle = screen.getByRole("button", { name: /Field edits/ });
	fireEvent.click(toggle);
	expect(await screen.findByText("Notes changed")).toBeInTheDocument();

	fireEvent.click(toggle);
	await waitFor(() => {
		expect(screen.queryByText("Notes changed")).toBeNull();
	});
});

test("an empty timeline shows the EmptyState default, not a bare list", () => {
	render(() => <Timeline entries={[]} />);
	expect(screen.queryAllByRole("listitem")).toHaveLength(0);
	expect(screen.queryByRole("button")).toBeNull();
	expect(screen.getByRole("heading")).toBeInTheDocument();
	expect(screen.queryByText("No history yet.")).toBeNull();
});

test("a Timeline.Empty replaces the default empty state", () => {
	render(() => (
		<Timeline entries={[]}>
			<Timeline.Empty>
				<p>Nothing logged</p>
			</Timeline.Empty>
		</Timeline>
	));
	expect(screen.getByText("Nothing logged")).toBeInTheDocument();
	expect(screen.queryByRole("heading")).toBeNull();
});

test("a Timeline.Empty stays out while there are entries", () => {
	render(() => (
		<Timeline entries={entries}>
			<Timeline.Empty>
				<p>Nothing logged</p>
			</Timeline.Empty>
		</Timeline>
	));
	expect(screen.queryByText("Nothing logged")).toBeNull();
	expect(screen.getAllByRole("listitem").length).toBeGreaterThan(0);
});

test("filters hiding every entry show No matches, and Clear filters brings them all back", async () => {
	const onlyMuted: TimelineEntry[] = [
		{
			id: "1",
			at: 1_700_000_000_000,
			kind: "Field edits",
			title: "Notes changed",
			muted: true,
		},
	];
	render(() => <Timeline entries={onlyMuted} />);
	expect(screen.getByText("No matches")).toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
	await waitFor(() => {
		expect(screen.getByText("Notes changed")).toBeInTheDocument();
	});
	expect(screen.queryByText("No matches")).toBeNull();
});

test("shows each entry's date and time when no day header names the day", () => {
	render(() => <Timeline entries={entries} />);
	// Entry 4 (Emails) has no actor, so its meta row is the date and time
	// alone, with no " · actor" after it.
	const at = new Date(1_760_000_000_000);
	const date = at.toLocaleDateString(undefined, {
		year: "numeric",
		month: "short",
		day: "numeric",
	});
	const time = at.toLocaleTimeString(undefined, {
		hour: "2-digit",
		minute: "2-digit",
	});
	expect(screen.getByText(`${date}, ${time}`)).toBeInTheDocument();
});

test("under a day header, each entry shows only its time", () => {
	const at = 1_760_000_000_000;
	render(() => (
		<Timeline
			groupByDay
			entries={[{ id: "t", at, kind: "K", title: "Timed" }]}
		/>
	));
	const time = new Date(at).toLocaleTimeString(undefined, {
		hour: "2-digit",
		minute: "2-digit",
	});
	expect(screen.getByText(time)).toBeInTheDocument();
});

test("a kind with only some entries muted starts visible (filter is per kind, not per entry)", () => {
	const mixed: TimelineEntry[] = [
		{ id: "m1", at: 10, kind: "Mixed", title: "Not muted entry" },
		{
			id: "m2",
			at: 20,
			kind: "Mixed",
			title: "Muted entry sharing the kind",
			muted: true,
		},
	];
	render(() => <Timeline entries={mixed} />);
	// "Mixed" is not uniformly muted, so the kind is not collapsed by default:
	// both rows show. `muted` only dims a row (opacity); it does not remove it
	// from a kind that also has non-muted, signal-worthy entries.
	expect(screen.getByText("Not muted entry")).toBeInTheDocument();
	expect(
		screen.getByText("Muted entry sharing the kind")
	).toBeInTheDocument();
});

test("every entry kind (icon, detail, no-actor, muted) renders its title", () => {
	const all: TimelineEntry[] = [
		{ id: "a", at: 1, kind: "K", title: "Plain entry" },
		{
			id: "b",
			at: 2,
			kind: "K",
			title: "With detail",
			detail: "some detail",
		},
		{ id: "c", at: 3, kind: "K", title: "With actor", actor: "Sam" },
		{ id: "d", at: 4, kind: "K", title: "With icon", icon: "check" },
		{ id: "e", at: 5, kind: "K", title: "Muted entry", muted: true },
	];
	render(() => <Timeline entries={all} collapseMuted={false} />);
	for (const entry of all) {
		expect(screen.getByText(entry.title)).toBeInTheDocument();
	}
	expect(screen.getByText("some detail")).toBeInTheDocument();
});

/**
 * Stubs IntersectionObserver and returns a `fire` that calls the callback the
 * component registered, with the given entries. jsdom has no observer.
 */
function stubIntersectionObserver(): (isIntersecting: boolean) => void {
	const observed: { callback?: IntersectionObserverCallback } = {};
	class StubIntersectionObserver {
		constructor(callback: IntersectionObserverCallback) {
			observed.callback = callback;
		}
		observe(): void {}
		unobserve(): void {}
		disconnect(): void {}
	}
	vi.stubGlobal("IntersectionObserver", StubIntersectionObserver);
	return (isIntersecting) => {
		observed.callback?.(
			[{ isIntersecting }] as IntersectionObserverEntry[],
			{} as IntersectionObserver
		);
	};
}

/** `count` entries, one per hour, newest last. */
function manyEntries(count: number): TimelineEntry[] {
	return Array.from({ length: count }, (_, index) => ({
		id: `e${String(index)}`,
		at: 1_700_000_000_000 + index * 3_600_000,
		kind: "K",
		title: `Event ${String(index)}`,
	}));
}

describe("controlled mode", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	test('filters="none" renders no kind toggles and shows every entry', () => {
		render(() => <Timeline entries={entries} filters="none" />);
		expect(screen.queryByRole("button")).toBeNull();
		// The muted kind is not collapsed when the parent does the filtering.
		expect(screen.getByText("Notes changed")).toBeInTheDocument();
		expect(screen.getByText("Email sent: approval")).toBeInTheDocument();
		expect(screen.getAllByRole("listitem")).toHaveLength(entries.length);
	});

	test.each([
		{ href: "/community/tasks?id=1", isLink: true },
		{ href: undefined, isLink: false },
	])("href=$href renders a link: $isLink", ({ href, isLink }) => {
		render(() => (
			<Timeline
				entries={[
					{
						id: "1",
						at: 1_700_000_000_000,
						kind: "Transitions",
						title: "Applied",
						href,
					},
				]}
			/>
		));
		const link = screen.queryByRole("link", { name: "Applied" });
		if (!isLink) {
			expect(link).toBeNull();
			return;
		}
		expect(link?.tagName).toBe("A");
		expect(link).toHaveAttribute("href", href);
	});

	test("selected sets aria-current on that row only", () => {
		render(() => (
			<Timeline
				entries={[
					{ id: "1", at: 2, kind: "K", title: "First" },
					{
						id: "2",
						at: 1,
						kind: "K",
						title: "Second",
						selected: true,
					},
				]}
			/>
		));
		const rows = screen.getAllByRole("listitem");
		expect(rows[0]).not.toHaveAttribute("aria-current");
		expect(rows[1]).toHaveAttribute("aria-current", "true");
	});

	test("onEndReached fires once while the sentinel stays on screen", () => {
		const intersect = stubIntersectionObserver();
		const onEndReached = vi.fn();
		render(() => (
			<Timeline entries={entries} onEndReached={onEndReached} />
		));
		intersect(true);
		intersect(true);
		expect(onEndReached).toHaveBeenCalledTimes(1);
	});

	test("onEndReached does not fire while the sentinel is off screen", () => {
		const intersect = stubIntersectionObserver();
		const onEndReached = vi.fn();
		render(() => (
			<Timeline entries={entries} onEndReached={onEndReached} />
		));
		intersect(false);
		expect(onEndReached).not.toHaveBeenCalled();
	});

	test("loadingMore shows the loader", () => {
		render(() => <Timeline entries={entries} loadingMore />);
		expect(screen.getByRole("status")).toBeInTheDocument();
	});

	test("no loader without loadingMore", () => {
		render(() => <Timeline entries={entries} />);
		expect(screen.queryByRole("status")).toBeNull();
	});

	test("groupByDay renders one header per day, newest day first", () => {
		const day = 86_400_000;
		const base = new Date(2026, 5, 10, 12).getTime();
		render(() => (
			<Timeline
				groupByDay
				entries={[
					{ id: "a", at: base, kind: "K", title: "Morning" },
					{ id: "b", at: base + 60_000, kind: "K", title: "Noon" },
					{ id: "c", at: base - day, kind: "K", title: "Yesterday" },
				]}
			/>
		));
		const headings = screen.getAllByRole("heading", { level: 3 });
		expect(headings).toHaveLength(2);
		expect(headings[0]).toHaveTextContent(
			new Date(base + 60_000).toLocaleDateString(undefined, {
				year: "numeric",
				month: "short",
				day: "numeric",
			})
		);
		expect(screen.getByText("Yesterday")).toBeInTheDocument();
	});

	test("without groupByDay there are no day headers", () => {
		render(() => <Timeline entries={entries} />);
		expect(screen.queryByRole("heading")).toBeNull();
	});

	test("virtualize renders only a window of a long list when it can measure", () => {
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe(): void {}
				unobserve(): void {}
				disconnect(): void {}
			}
		);
		vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(
			400
		);
		vi.spyOn(
			HTMLElement.prototype,
			"getBoundingClientRect"
		).mockReturnValue({ top: 0, height: 49 } as DOMRect);
		const long = manyEntries(200);
		render(() => (
			<div
				ref={(element) => {
					element.style.setProperty("overflow-y", "auto");
				}}
			>
				<Timeline entries={long} virtualize />
			</div>
		));
		const rendered = screen.getAllByRole("listitem").length;
		expect(rendered).toBeGreaterThan(0);
		expect(rendered).toBeLessThan(long.length);
		expect(screen.getByText("Event 199")).toBeInTheDocument();
	});

	test("virtualize falls back to rendering every row when it cannot measure", () => {
		const long = manyEntries(200);
		render(() => <Timeline entries={long} virtualize />);
		expect(screen.getAllByRole("listitem")).toHaveLength(long.length);
	});
});

describe("review fixes", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	test("onEndReached re-fires after the entry count grows, sentinel still visible", () => {
		const fire = stubIntersectionObserver();
		const onEndReached = vi.fn();
		const [items, setItems] = createSignal(manyEntries(3));
		render(() => (
			<Timeline entries={items()} onEndReached={onEndReached} />
		));
		fire(true);
		expect(onEndReached).toHaveBeenCalledTimes(1);
		setItems(manyEntries(6));
		expect(onEndReached).toHaveBeenCalledTimes(2);
	});

	test("onEndReached re-fires after a load that added no entries", () => {
		const fire = stubIntersectionObserver();
		const onEndReached = vi.fn();
		const [loading, setLoading] = createSignal(false);
		render(() => (
			<Timeline
				entries={manyEntries(3)}
				loadingMore={loading()}
				onEndReached={onEndReached}
			/>
		));
		fire(true);
		expect(onEndReached).toHaveBeenCalledTimes(1);
		setLoading(true);
		setLoading(false);
		expect(onEndReached).toHaveBeenCalledTimes(2);
	});

	test("no sentinel and no onEndReached for an empty timeline", () => {
		const fire = stubIntersectionObserver();
		const onEndReached = vi.fn();
		render(() => <Timeline entries={[]} onEndReached={onEndReached} />);
		fire(true);
		expect(onEndReached).not.toHaveBeenCalled();
	});

	test("a focused row link keeps its DOM node when the entries update", () => {
		const [items, setItems] = createSignal<TimelineEntry[]>([
			{
				id: "a",
				at: 2_000_000_000_000,
				kind: "K",
				title: "Newest",
				href: "/a",
			},
			{ id: "b", at: 1_000_000_000_000, kind: "K", title: "Older" },
		]);
		render(() => <Timeline entries={items()} />);
		const link = screen.getByRole("link", { name: "Newest" });
		link.focus();
		setItems((previous) => [
			...previous,
			{ id: "c", at: 500_000_000_000, kind: "K", title: "Oldest" },
		]);
		expect(screen.getByRole("link", { name: "Newest" })).toBe(link);
		expect(document.activeElement).toBe(link);
	});

	test("groupByDay follows its prop reactively", () => {
		const [grouped, setGrouped] = createSignal(false);
		const base = new Date(2026, 5, 10, 12).getTime();
		render(() => (
			<Timeline
				groupByDay={grouped()}
				entries={[
					{ id: "a", at: base, kind: "K", title: "Morning" },
					{
						id: "b",
						at: base - 86_400_000,
						kind: "K",
						title: "Yesterday",
					},
				]}
			/>
		));
		expect(screen.queryByRole("heading")).toBeNull();
		setGrouped(true);
		expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(2);
	});
});

describe("order", () => {
	const ranked: TimelineEntry[] = [
		{ id: "best", at: 1_700_000_000_000, kind: "Matches", title: "Best" },
		{
			id: "second",
			at: 1_800_000_000_000,
			kind: "Matches",
			title: "Second",
		},
	];

	test('"given" keeps the order the entries arrive in, not newest first', () => {
		render(() => (
			<Timeline entries={ranked} order="given" filters="none" />
		));
		const titles = screen
			.getAllByRole("listitem")
			.map((li) => li.textContent);
		expect(titles[0]).toContain("Best");
		expect(titles[1]).toContain("Second");
	});

	test('"newest" (the default) still sorts newest first', () => {
		render(() => <Timeline entries={ranked} filters="none" />);
		const titles = screen
			.getAllByRole("listitem")
			.map((li) => li.textContent);
		expect(titles[0]).toContain("Second");
	});

	test('"given" appends a loaded page after the rows already shown', () => {
		const [list, setList] = createSignal(ranked);
		render(() => (
			<Timeline entries={list()} order="given" filters="none" />
		));
		setList([
			...ranked,
			{
				id: "third",
				at: 1_600_000_000_000,
				kind: "Matches",
				title: "Third",
			},
		]);
		const titles = screen
			.getAllByRole("listitem")
			.map((li) => li.textContent);
		expect(titles).toHaveLength(3);
		expect(titles[0]).toContain("Best");
		expect(titles[1]).toContain("Second");
		expect(titles[2]).toContain("Third");
	});

	test('"given" with day headers is rejected by the type', () => {
		// @ts-expect-error -- given order cannot group by day: the type forbids it
		const props: TimelineProps = {
			entries: ranked,
			order: "given",
			groupByDay: true,
		};
		expect(props.order).toBe("given");
	});

	test('"given" renders each row once, keyed by its id', () => {
		const list = [
			...ranked,
			{
				id: "third",
				at: 1_600_000_000_000,
				kind: "Matches",
				title: "Third",
			},
		];
		render(() => <Timeline entries={list} order="given" filters="none" />);
		const items = screen.getAllByRole("listitem");
		expect(items).toHaveLength(3);
		expect(screen.getAllByText("Third")).toHaveLength(1);
	});
});

/** Nine in the morning, on the Nth day of January 2026. */
function day(hour: number): number {
	return new Date(2026, 0, 10 + hour, 9).getTime();
}

describe("fix wave: ids, day headers, tone", () => {
	test("a repeated id is dropped and the first entry wins", () => {
		const list: TimelineEntry[] = [
			{ id: "dup", at: 1_800_000_000_000, kind: "A", title: "First" },
			{ id: "dup", at: 1_700_000_000_000, kind: "A", title: "Second" },
		];
		render(() => <Timeline entries={list} />);
		expect(screen.getAllByRole("listitem")).toHaveLength(1);
		expect(screen.getByText("First")).toBeInTheDocument();
		expect(screen.queryByText("Second")).toBeNull();
	});

	test("a dropped duplicate on another day leaves no orphan day header", () => {
		const list: TimelineEntry[] = [
			{ id: "dup", at: day(1), kind: "A", title: "First" },
			{ id: "dup", at: day(2), kind: "A", title: "Second" },
		];
		render(() => <Timeline entries={list} groupByDay />);
		expect(screen.getAllByRole("heading")).toHaveLength(1);
	});

	test("groupByDay is ignored for order given, even if a caller passes it", () => {
		const props = {
			entries,
			order: "given",
			groupByDay: true,
		} as unknown as TimelineProps;
		render(() => <Timeline {...props} />);
		expect(screen.queryByRole("heading")).toBeNull();
	});

	test("groupByDay still shows day headers under the default order", () => {
		render(() => <Timeline entries={entries} groupByDay />);
		expect(screen.getAllByRole("heading").length).toBeGreaterThan(0);
	});

	test("a warning tone marks the row, and a row without one has no tone", () => {
		const list: TimelineEntry[] = [
			{
				id: "w",
				at: 1_800_000_000_000,
				kind: "A",
				title: "Late",
				tone: "warning",
			},
			{ id: "n", at: 1_700_000_000_000, kind: "A", title: "Fine" },
		];
		render(() => <Timeline entries={list} />);
		const [late, fine] = screen.getAllByRole("listitem");
		expect(late).toHaveAttribute("data-tone", "warning");
		expect(fine).not.toHaveAttribute("data-tone");
	});

	test("a sentence row bolds its actor and subject, with the verb between", () => {
		render(() => (
			<Timeline
				entries={[
					{
						id: "s",
						at: 1_800_000_000_000,
						kind: "K",
						title: "Ada changed the bio of Tom",
						actor: "Ada",
						verb: "changed the bio of",
						subject: "Tom",
					},
				]}
			/>
		));
		const row = screen.getByRole("listitem");
		const bold = row.querySelectorAll("b");
		expect(bold).toHaveLength(2);
		expect(bold[0]).toHaveTextContent("Ada");
		expect(bold[1]).toHaveTextContent("Tom");
		expect(row).toHaveTextContent("Ada changed the bio of Tom");
	});

	test("a linked sentence row is named by the visible sentence", () => {
		render(() => (
			<Timeline
				entries={[
					{
						id: "s",
						at: 1_800_000_000_000,
						kind: "K",
						title: "Ada changed the bio of Tom",
						actor: "Ada",
						verb: "changed the bio of",
						subject: "Tom",
						href: "/people/tom",
					},
				]}
			/>
		));
		const link = screen.getByRole("link", {
			name: "Ada changed the bio of Tom",
		});
		expect(link).not.toHaveAttribute("aria-label");
	});

	test("a linked sentence row takes the title's top margin (the link's class carries it)", () => {
		render(() => (
			<Timeline
				entries={[
					{
						id: "s",
						at: 1_800_000_000_000,
						kind: "K",
						title: "Ada changed the bio of Tom",
						actor: "Ada",
						verb: "changed the bio of",
						subject: "Tom",
						href: "/people/tom",
					},
				]}
			/>
		));
		const link = screen.getByRole("link");
		expect(link.className).toMatch(/titleLink/);
		expect(link.parentElement?.className).toMatch(/body/);
	});

	test("a row with an actor and a verb but no subject reads as a sentence with one bold part", () => {
		render(() => (
			<Timeline
				entries={[
					{
						id: "s1",
						at: 1_800_000_000_000,
						kind: "K",
						title: "Signed in a CLI",
						actor: "Ada Lovelace",
						verb: "signed in a CLI",
					},
				]}
			/>
		));
		const row = screen.getByRole("listitem");
		const bold = row.querySelectorAll("b");
		expect(bold).toHaveLength(1);
		expect(bold[0]).toHaveTextContent("Ada Lovelace");
		expect(row).toHaveTextContent("Ada Lovelace signed in a CLI");
		expect(row.textContent.endsWith(" ")).toBe(false);
	});

	test("a verb without an actor shows its title, not a half sentence", () => {
		render(() => (
			<Timeline
				entries={[
					{
						id: "h",
						at: 1_800_000_000_000,
						kind: "K",
						title: "Bio changed",
						verb: "changed the bio of",
						subject: "Tom",
					},
				]}
			/>
		));
		const row = screen.getByRole("listitem");
		expect(row.querySelector("b")).toBeNull();
		expect(row).toHaveTextContent("Bio changed");
	});

	test("the meta separators read as ' · ' for copy and screen readers", () => {
		render(() => (
			<Timeline
				entries={[
					{
						id: "m",
						at: 1_800_000_000_000,
						kind: "K",
						title: "Ada changed the bio of Tom",
						actor: "Ada",
						verb: "changed the bio of",
						subject: "Tom",
						feature: "Door",
					},
				]}
			/>
		));
		const feature = screen.getByText("Door");
		expect(feature.parentElement?.textContent).toMatch(/^Door · /);
	});

	test("a change renders its before, the arrow, and its after", () => {
		render(() => (
			<Timeline
				entries={[
					{
						id: "c",
						at: 1_800_000_000_000,
						kind: "K",
						title: "Bio changed",
						change: { before: "Empty", after: "Product designer" },
					},
				]}
			/>
		));
		expect(screen.getByText("Empty")).toBeInTheDocument();
		expect(screen.getByText("→")).toBeInTheDocument();
		expect(screen.getByText("Product designer")).toBeInTheDocument();
	});

	test("a feature sits before the time in the meta line; the actor moves into the sentence", () => {
		render(() => (
			<Timeline
				entries={[
					{
						id: "f",
						at: 1_800_000_000_000,
						kind: "K",
						title: "Ada changed the bio of Tom",
						actor: "Ada",
						verb: "changed the bio of",
						subject: "Tom",
						feature: "Community",
					},
				]}
			/>
		));
		const feature = screen.getByText("Community");
		const meta = feature.parentElement;
		expect(meta).toHaveTextContent(/^Community/);
		expect(meta).not.toHaveTextContent("Ada");
	});

	test("a row without a verb keeps the actor in the meta line", () => {
		render(() => (
			<Timeline
				entries={[
					{
						id: "p",
						at: 1_800_000_000_000,
						kind: "K",
						title: "Applied",
						actor: "Marc",
					},
				]}
			/>
		));
		const row = screen.getByRole("listitem");
		expect(row.querySelector("b")).toBeNull();
		expect(row).toHaveTextContent("Applied");
		expect(row).toHaveTextContent("Marc");
	});

	test("the last row of a day and of the list has its line hidden; others do not", () => {
		const noon = new Date(2027, 0, 15, 12).getTime();
		const twoDaysEarlier = noon - 2 * 86_400_000;
		render(() => (
			<Timeline
				groupByDay
				entries={[
					{ id: "a", at: noon, kind: "K", title: "A" },
					{ id: "b", at: noon - 60_000, kind: "K", title: "B" },
					{ id: "c", at: twoDaysEarlier, kind: "K", title: "C" },
				]}
			/>
		));
		const [newest, middle, oldest] = screen.getAllByRole("listitem");
		// The newest row is followed by the middle one on the same day: its line runs on.
		expect(newest).not.toHaveAttribute("data-last");
		// The middle row ends its day (a day header follows), and the oldest ends the list.
		expect(middle).toHaveAttribute("data-last");
		expect(oldest).toHaveAttribute("data-last");
	});

	test("kind counts and toggles count one entry per id", () => {
		const list: TimelineEntry[] = [
			{ id: "x", at: 1_800_000_000_000, kind: "Emails", title: "Sent" },
			{ id: "x", at: 1_700_000_000_000, kind: "Comments", title: "Dup" },
			{ id: "y", at: 1_750_000_000_000, kind: "Notes", title: "Other" },
		];
		render(() => <Timeline entries={list} />);
		expect(
			screen.getByRole("button", { name: "Emails (1)" })
		).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: /Comments/ })).toBeNull();
	});
});

test("a linked row opens the app's way; a click with a modifier stays the browser's", () => {
	const onOpen = vi.fn();
	render(() => (
		<Timeline
			onOpen={onOpen}
			entries={[
				{
					id: "l",
					at: 10,
					kind: "K",
					title: "Linked",
					href: "/tasks?task=t1",
				},
			]}
		/>
	));
	const link = screen.getByRole("link", { name: "Linked" });
	const modified = new MouseEvent("click", {
		bubbles: true,
		cancelable: true,
		ctrlKey: true,
	});
	link.dispatchEvent(modified);
	expect(modified.defaultPrevented).toBe(false);
	expect(onOpen).not.toHaveBeenCalled();

	const plain = new MouseEvent("click", { bubbles: true, cancelable: true });
	link.dispatchEvent(plain);
	expect(plain.defaultPrevented).toBe(true);
	expect(onOpen).toHaveBeenCalledWith("/tasks?task=t1");
});

test("without onOpen a linked row is a plain link", () => {
	render(() => (
		<Timeline
			entries={[
				{ id: "l", at: 10, kind: "K", title: "Linked", href: "/x" },
			]}
		/>
	));
	const plain = new MouseEvent("click", { bubbles: true, cancelable: true });
	screen.getByRole("link", { name: "Linked" }).dispatchEvent(plain);
	expect(plain.defaultPrevented).toBe(false);
});

/** Escapes a string so it matches literally inside a RegExp. */
function escapeRegExp(text: string): string {
	return text.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The button of the day header at `at`, named by its label and count. */
/** The day's header button; `count` is the `(N)` after its label. */
function dayButton(at: number, count?: string): HTMLElement {
	return screen.getByRole("button", {
		name: new RegExp(
			`${escapeRegExp(formatDate(at))}.*${escapeRegExp(count ?? "(2)")}`
		),
	});
}

/** zag's accordion acts on a click only once its trigger has focus. */
function press(element: HTMLElement): void {
	element.focus();
	fireEvent.click(element);
}

describe("collapsible days", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	const daysEntries: TimelineEntry[] = [
		{ id: "n1", at: day(2), kind: "K", title: "Newest one" },
		{ id: "n2", at: day(2) - 60_000, kind: "K", title: "Newest two" },
		{ id: "o1", at: day(1), kind: "K", title: "Older one" },
	];

	test("a collapsible day header has no aria-controls pointing at a missing element", () => {
		render(() => (
			<Timeline entries={daysEntries} groupByDay collapsibleDays />
		));
		expect(dayButton(day(2))).not.toHaveAttribute("aria-controls");
	});

	test("a day header shows aria-expanded, the indicator, the label and the (N) count", () => {
		render(() => (
			<Timeline entries={daysEntries} groupByDay collapsibleDays />
		));
		const header = dayButton(day(2));
		expect(header).toHaveAttribute("aria-expanded", "true");
		expect(header).toHaveTextContent("collapse_all");
		expect(header).toHaveTextContent("(2)");
		expect(dayButton(day(1), "(1)")).toHaveTextContent("(1)");
		expect(
			screen.getAllByRole("heading", { level: 3 })[0]
		).toContainElement(header);
	});

	test("clicking a day header hides and shows that day's rows", async () => {
		render(() => (
			<Timeline entries={daysEntries} groupByDay collapsibleDays />
		));
		const header = dayButton(day(2));
		press(header);
		await waitFor(() => {
			expect(header).toHaveAttribute("aria-expanded", "false");
		});
		expect(header).toHaveTextContent("expand_all");
		expect(screen.queryByText("Newest one")).toBeNull();
		expect(screen.queryByText("Newest two")).toBeNull();
		expect(screen.getByText("Older one")).toBeInTheDocument();

		press(header);
		await waitFor(() => {
			expect(header).toHaveAttribute("aria-expanded", "true");
		});
		expect(screen.getByText("Newest one")).toBeInTheDocument();
		expect(screen.getByText("Newest two")).toBeInTheDocument();
	});

	test("a collapsed day stays collapsed when more entries are appended", async () => {
		const [list, setList] = createSignal(daysEntries);
		render(() => <Timeline entries={list()} groupByDay collapsibleDays />);
		const header = dayButton(day(2));
		press(header);
		await waitFor(() => {
			expect(header).toHaveAttribute("aria-expanded", "false");
		});

		setList([
			...daysEntries,
			{
				id: "n3",
				at: day(2) - 120_000,
				kind: "K",
				title: "Newest three",
			},
		]);
		expect(dayButton(day(2), "(3)")).toHaveAttribute(
			"aria-expanded",
			"false"
		);
		expect(screen.queryByText("Newest three")).toBeNull();
	});

	test("a collapsed day the parent holds stays collapsed when the list remounts", () => {
		const [closed, setClosed] = createSignal<ReadonlySet<string>>(
			new Set([dayKey(day(2))])
		);
		const [mounted, setMounted] = createSignal(true);
		render(() => (
			<>
				<Show when={mounted()}>
					<Timeline
						entries={daysEntries}
						groupByDay
						collapsibleDays
						collapsedDays={closed()}
						onCollapsedDaysChange={setClosed}
					/>
				</Show>
			</>
		));
		setMounted(false);
		setMounted(true);
		expect(dayButton(day(2))).toHaveAttribute("aria-expanded", "false");
		expect(screen.queryByText("Newest one")).toBeNull();
	});

	test("a controlled day header reports the new closed set to the parent", async () => {
		const seen: ReadonlySet<string>[] = [];
		render(() => (
			<Timeline
				entries={daysEntries}
				groupByDay
				collapsibleDays
				onCollapsedDaysChange={(days) => {
					seen.push(days);
				}}
			/>
		));
		press(dayButton(day(2)));
		await waitFor(() => {
			expect(dayButton(day(2))).toHaveAttribute("aria-expanded", "false");
		});
		expect([...(seen.at(-1) ?? [])]).toEqual([dayKey(day(2))]);
	});

	test("the oldest day's count reads (N+) while more entries can load", () => {
		render(() => (
			<Timeline
				entries={daysEntries}
				groupByDay
				collapsibleDays
				hasMore
			/>
		));
		expect(dayButton(day(1), "(1+)")).toHaveTextContent("(1+)");
		expect(dayButton(day(2))).toHaveTextContent("(2)");
		expect(dayButton(day(2)).textContent).not.toContain("(2+)");
	});

	test("without collapsibleDays the day header stays a plain heading with no button", () => {
		render(() => <Timeline entries={daysEntries} groupByDay />);
		expect(screen.getAllByRole("heading")).toHaveLength(2);
		expect(screen.queryByRole("button", { name: /\(\d+\)/ })).toBeNull();
	});

	test("with virtualize, collapsing a day shrinks the window's spacers", async () => {
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe(): void {}
				unobserve(): void {}
				disconnect(): void {}
			}
		);
		vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(
			400
		);
		vi.spyOn(
			HTMLElement.prototype,
			"getBoundingClientRect"
		).mockReturnValue({ top: 0, height: 49 } as DOMRect);
		const long = manyEntries(200);
		render(() => (
			<div
				ref={(element) => {
					element.style.setProperty("overflow-y", "auto");
				}}
			>
				<Timeline
					entries={long}
					groupByDay
					collapsibleDays
					virtualize
				/>
			</div>
		));
		const list = screen.getAllByRole("listitem")[0]?.parentElement;
		const padBefore = Number.parseFloat(
			list?.style.getPropertyValue("--timeline-pad-bottom") ?? "NaN"
		);
		const header = screen.getAllByRole("button", { name: /\(\d+\)/ }).at(0);
		if (!header) throw new Error("no day header");
		press(header);
		await waitFor(() => {
			expect(header).toHaveAttribute("aria-expanded", "false");
		});
		const padAfter = Number.parseFloat(
			list?.style.getPropertyValue("--timeline-pad-bottom") ?? "NaN"
		);
		expect(padBefore).toBeGreaterThan(0);
		expect(padAfter).toBeLessThan(padBefore);
	});
});

test("marks the search matches in a plain title", () => {
	render(() => (
		<Timeline
			entries={[
				{
					id: "mail",
					at: 1_700_000_000_000,
					kind: "Emails",
					title: "Email sent to Ada",
				},
			]}
			highlight="mail"
		/>
	));
	expect(screen.getByText("mail", { selector: "mark" })).toBeInTheDocument();
});

test("marks the search matches inside a sentence's actor", () => {
	render(() => (
		<Timeline
			entries={[
				{
					id: "sentence",
					at: 1_700_000_000_000,
					kind: "People",
					title: "Ada Lovelace approved a perk for Lea Moser",
					actor: "Ada Lovelace",
					verb: "approved a perk for",
					subject: "Lea Moser",
				},
			]}
			highlight="ada"
		/>
	));
	const mark = screen.getByText("Ada", { selector: "mark" });
	expect(mark.closest("b")).not.toBeNull();
});

test("marks nothing without a highlight", () => {
	const { container } = render(() => (
		<Timeline
			entries={[
				{
					id: "1",
					at: 1_700_000_000_000,
					kind: "Emails",
					title: "Email sent to Ada",
				},
			]}
		/>
	));
	expect(container.querySelector("mark")).toBeNull();
});

const adaEntry: TimelineEntry = {
	id: "ada",
	at: 1_700_000_000_000,
	kind: "Emails",
	title: "Email sent to Ada",
};

test("a whitespace-only highlight marks nothing", () => {
	const { container } = render(() => (
		<Timeline entries={[adaEntry]} highlight=" " />
	));
	expect(container.querySelector("mark")).toBeNull();
});

test("each word of a multi-word highlight is marked", () => {
	const { container } = render(() => (
		<Timeline
			entries={[
				{
					id: "perk",
					at: 1_700_000_000_000,
					kind: "People",
					title: "Ada approved the perk",
				},
			]}
			highlight="ada perk"
		/>
	));
	const marks = Array.from(
		container.querySelectorAll("mark"),
		(mark) => mark.textContent
	);
	expect(marks).toEqual(["Ada", "perk"]);
});

test("a trailing space in the highlight does not mark a space", () => {
	const { container } = render(() => (
		<Timeline entries={[adaEntry]} highlight="ada " />
	));
	const marks = Array.from(
		container.querySelectorAll("mark"),
		(mark) => mark.textContent
	);
	expect(marks).toEqual(["Ada"]);
});

test("changing the highlight through a signal updates the marks", () => {
	const [query, setQuery] = createSignal("mail");
	const { container } = render(() => (
		<Timeline entries={[adaEntry]} highlight={query()} />
	));
	expect(screen.getByText("mail", { selector: "mark" })).toBeInTheDocument();
	setQuery("ada");
	expect(screen.getByText("Ada", { selector: "mark" })).toBeInTheDocument();
	expect(container.querySelectorAll("mark")).toHaveLength(1);
	setQuery("");
	expect(container.querySelector("mark")).toBeNull();
});
