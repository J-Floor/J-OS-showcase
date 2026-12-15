// @vitest-environment happy-dom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import { createSignal, type JSX } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useFlooredLog } from "../data/useFlooredLog.ts";
import { useQuery } from "../data/useQuery.ts";
import { OpenLinkContext, type OpenLink } from "../entity/openLink.tsx";

import { LogView, type LogSource } from "./LogView.tsx";
import { useLogSearch } from "./useLogSearch.ts";

vi.mock("../data/useFlooredLog.ts", () => ({ useFlooredLog: vi.fn() }));
const { navigate } = vi.hoisted(() => ({ navigate: vi.fn() }));
vi.mock("@solidjs/router", () => ({ useNavigate: () => navigate }));
vi.mock("../data/useQuery.ts", () => ({ useQuery: vi.fn() }));
vi.mock("./useLogSearch.ts", () => ({ useLogSearch: vi.fn() }));

/** Renders under a link opener that navigates, as the app does for a link
 *  with no peek; the shell's provider is not mounted in these tests. */
function renderLog(ui: () => JSX.Element) {
	const link: OpenLink = {
		open: (href) => {
			navigate(href);
		},
		warm: () => {},
	};
	return render(() => (
		<OpenLinkContext.Provider value={link}>{ui()}</OpenLinkContext.Provider>
	));
}

function perkRow(id: string, title: string, at = 1_800_000_000_000) {
	return {
		_id: id,
		at,
		kind: "perk.created",
		title: "Created a perk",
		module: "perks",
		actor: "system",
		label: title,
		details: { type: "none" },
	};
}

/** A floored log as the hook returns it: an accessor for each field. */
function floored(
	rows: unknown[] | undefined,
	isLoadMoreFailed = false,
	isFailed = false
) {
	return {
		rows: () => rows,
		failed: () => isFailed,
		canLoadMore: () => true,
		loadingMore: () => false,
		loadMoreFailed: () => isLoadMoreFailed,
		loadMore: vi.fn(() => Promise.resolve()),
	};
}

/** The search as the hook returns it. */
function search(
	rows: unknown[] | undefined,
	isLoadMoreFailed = false,
	isFailed = false
) {
	return {
		rows: () => rows,
		failed: () => isFailed,
		loadMoreFailed: () => isLoadMoreFailed,
		loadingMore: () => false,
		loadMore: vi.fn(),
		retry: vi.fn(),
	};
}

/** Subject rows keyed by the subject's entity, so a switch shows the new
 *  subject's rows only. The mock reads the args accessor, as the real hook. */
const ROWS_BY_ENTITY: Record<string, unknown[]> = {
	"perks:a": [perkRow("rowA", "Row for subject A")],
	"perks:b": [perkRow("rowB", "Row for subject B")],
};

/** A subject query as convex-solidjs runs one: each mounted instance holds
 *  the data it last showed. With keepPreviousData on, a changed subject keeps
 *  showing that data until its own rows arrive, so the mock stays on the old
 *  rows (the rows for B never arrive in this test). With it off, the
 *  instance shows the new subject's rows at once. */
function subjectQuery(
	_query: unknown,
	args: () => { subject: { entity: string } },
	options:
		| { keepPreviousData?: boolean }
		| (() => { keepPreviousData?: boolean })
) {
	const resolved = typeof options === "function" ? options() : options;
	const shouldKeep = resolved.keepPreviousData !== false;
	let shownFor: string | undefined;
	let shown: unknown[] | undefined;
	return {
		data: () => {
			const entity = args().subject.entity;
			if (shownFor === undefined || !shouldKeep) {
				shown = ROWS_BY_ENTITY[entity];
				shownFor = entity;
			}
			return shown;
		},
	};
}

beforeEach(() => {
	vi.mocked(useFlooredLog).mockReturnValue(
		floored([perkRow("row1", "Free coffee")]) as never
	);
	vi.mocked(useQuery).mockImplementation(subjectQuery as never);
	vi.mocked(useLogSearch).mockReturnValue(
		search([perkRow("match1", "Free coffee")]) as never
	);
});

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

describe("LogView sources", () => {
	it("pages the whole log when given a filter", () => {
		renderLog(() => <LogView source={{ filter: { module: "perks" } }} />);
		expect(useFlooredLog).toHaveBeenCalled();
		expect(useQuery).not.toHaveBeenCalled();
		expect(useLogSearch).not.toHaveBeenCalled();
		expect(screen.getByText("Free coffee")).toBeInTheDocument();
	});

	it("reads one bounded history when given a subject, without keeping the last one's rows", () => {
		renderLog(() => (
			<LogView source={{ subject: { entity: "perks:a" } }} />
		));
		expect(useQuery).toHaveBeenCalled();
		expect(useFlooredLog).not.toHaveBeenCalled();
		expect(useLogSearch).not.toHaveBeenCalled();
		expect(vi.mocked(useQuery).mock.calls[0]?.[2]).toEqual({
			keepPreviousData: false,
		});
	});

	it("searches, with no Best matches header, when given a q", () => {
		renderLog(() => <LogView source={{ filter: {}, q: "coffee" }} />);
		expect(useLogSearch).toHaveBeenCalled();
		expect(useFlooredLog).not.toHaveBeenCalled();
		expect(screen.queryByText("Best matches")).toBeNull();
	});

	it("marks the matched text in a row title", () => {
		renderLog(() => <LogView source={{ filter: {}, q: "coffee" }} />);
		expect(
			screen.getByText("coffee", { selector: "mark" })
		).toBeInTheDocument();
	});

	it("searches the page the filter names", () => {
		renderLog(() => (
			<LogView source={{ filter: { page: "space" }, q: "coffee" }} />
		));
		const args = vi.mocked(useLogSearch).mock.calls.at(0)?.[0];
		expect(args?.()).toEqual({ text: "coffee", page: "space" });
	});

	it("shows the empty title once a filtered log has loaded with no rows", () => {
		vi.mocked(useFlooredLog).mockReturnValue(floored([]) as never);
		renderLog(() => (
			<LogView source={{ filter: {} }} emptyTitle="Nothing here" />
		));
		expect(screen.getByText("Nothing here")).toBeInTheDocument();
	});

	it("does not show the empty title while the log is still loading", () => {
		vi.mocked(useFlooredLog).mockReturnValue(floored(undefined) as never);
		renderLog(() => (
			<LogView source={{ filter: {} }} emptyTitle="Nothing here" />
		));
		expect(screen.queryByText("Nothing here")).toBeNull();
	});
});

describe("LogView switching on one mounted view", () => {
	it("A to B shows only B's rows, never A's", () => {
		const [source, setSource] = createSignal<LogSource>({
			subject: { entity: "perks:a" },
		});
		renderLog(() => <LogView source={source()} />);
		expect(screen.getByText("Row for subject A")).toBeInTheDocument();

		setSource({ subject: { entity: "perks:b" } });
		expect(screen.getByText("Row for subject B")).toBeInTheDocument();
		expect(screen.queryByText("Row for subject A")).toBeNull();
	});

	it("asks convex for each subject with keepPreviousData off", () => {
		renderLog(() => (
			<LogView source={{ subject: { entity: "perks:a" } }} />
		));
		for (const call of vi.mocked(useQuery).mock.calls) {
			expect(call[2]).toEqual({ keepPreviousData: false });
		}
	});

	it("A to B to A shows A's rows again, not a stale mix", () => {
		const [source, setSource] = createSignal<LogSource>({
			subject: { entity: "perks:a" },
		});
		renderLog(() => <LogView source={source()} />);
		setSource({ subject: { entity: "perks:b" } });
		setSource({ subject: { entity: "perks:a" } });
		expect(screen.getByText("Row for subject A")).toBeInTheDocument();
		expect(screen.queryByText("Row for subject B")).toBeNull();
	});

	it("filter to q shows the matches only, and the floored rows go", () => {
		const [source, setSource] = createSignal<LogSource>({ filter: {} });
		renderLog(() => <LogView source={source()} />);
		expect(screen.getByText("Free coffee")).toBeInTheDocument();
		expect(screen.queryByText("Best matches")).toBeNull();

		setSource({ filter: {}, q: "coffee" });
		expect(
			screen.getByText("coffee", { selector: "mark" })
		).toBeInTheDocument();
		expect(screen.queryByText("Best matches")).toBeNull();
		expect(useLogSearch).toHaveBeenCalled();
	});

	it("q to subject drops the search matches", () => {
		const [source, setSource] = createSignal<LogSource>({
			filter: {},
			q: "coffee",
		});
		renderLog(() => <LogView source={source()} />);
		expect(
			screen.getByText("coffee", { selector: "mark" })
		).toBeInTheDocument();

		setSource({ subject: { entity: "perks:b" } });
		expect(screen.queryByText("coffee", { selector: "mark" })).toBeNull();
		expect(screen.getByText("Row for subject B")).toBeInTheDocument();
	});
});

describe("LogView failures", () => {
	it("keeps the loaded rows and offers Try again when an older page fails", () => {
		const log = floored([perkRow("row1", "Free coffee")], true);
		vi.mocked(useFlooredLog).mockReturnValue(log as never);
		renderLog(() => <LogView source={{ filter: {} }} />);
		expect(screen.getByText("Free coffee")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "Try again" }));
		expect(log.loadMore).toHaveBeenCalledTimes(1);
	});

	it("offers Try again for a failed floor head and reads the floor again", () => {
		vi.mocked(useFlooredLog).mockReturnValue(
			floored(undefined, false, true) as never
		);
		renderLog(() => <LogView source={{ filter: {} }} />);
		expect(screen.getByText("Couldn't load the log")).toBeInTheDocument();
		const before = vi.mocked(useFlooredLog).mock.calls.length;
		fireEvent.click(screen.getByRole("button", { name: "Try again" }));
		expect(vi.mocked(useFlooredLog).mock.calls.length).toBeGreaterThan(
			before
		);
	});

	it("keeps the matches and offers Try again when a later search page fails", () => {
		const matches = search([perkRow("match1", "Free coffee")], true);
		vi.mocked(useLogSearch).mockReturnValue(matches as never);
		renderLog(() => <LogView source={{ filter: {}, q: "coffee" }} />);
		expect(
			screen.getByText("coffee", { selector: "mark" })
		).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "Try again" }));
		expect(matches.retry).toHaveBeenCalledTimes(1);
	});

	it("offers Try again for a failed first search page", () => {
		const matches = search(undefined, false, true);
		vi.mocked(useLogSearch).mockReturnValue(matches as never);
		renderLog(() => <LogView source={{ filter: {}, q: "coffee" }} />);
		expect(screen.getByText("Couldn't search the log")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "Try again" }));
		expect(matches.retry).toHaveBeenCalledTimes(1);
	});

	it("shows no Try again while nothing has failed", () => {
		renderLog(() => <LogView source={{ filter: {} }} />);
		expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
	});
});

describe("LogView search order", () => {
	it("keeps the server's relevance order, not newest first", () => {
		vi.mocked(useLogSearch).mockReturnValue(
			search([
				perkRow("best", "Best match", 1_700_000_000_000),
				perkRow("newer", "Newer match", 1_800_000_000_000),
			]) as never
		);
		renderLog(() => <LogView source={{ filter: {}, q: "match" }} />);
		const items = screen
			.getAllByRole("listitem")
			.map((li) => li.textContent);
		expect(items[0]).toContain("Best match");
		expect(items[1]).toContain("Newer match");
	});
});

describe("LogView names the person a row is about", () => {
	const personRow = {
		...perkRow("rowP", "Dinner"),
		kind: "application.scored",
		title: "Application scored",
		personName: "Grace Hopper",
		label: undefined,
	};

	it("leads each row with the person on the By-them side", () => {
		vi.mocked(useQuery).mockReturnValueOnce({
			data: () => [personRow],
		} as never);
		renderLog(() => (
			<LogView
				source={{ subject: { person: "p1" as never, side: "by" } }}
			/>
		));
		expect(
			screen.getByText("Grace Hopper: Application scored")
		).toBeInTheDocument();
	});

	it("does not repeat the name on the About side", () => {
		vi.mocked(useQuery).mockReturnValueOnce({
			data: () => [personRow],
		} as never);
		renderLog(() => (
			<LogView
				source={{ subject: { person: "p1" as never, side: "about" } }}
			/>
		));
		expect(screen.getByText("Application scored")).toBeInTheDocument();
		expect(
			screen.queryByText("Grace Hopper: Application scored")
		).toBeNull();
	});
});

describe("LogView never links a row to the subject on screen", () => {
	const aboutAda = {
		...perkRow("rowSelf", "Verified"),
		kind: "application.scored",
		title: "Application scored",
		personId: "p1",
		personName: "Ada Lovelace",
		label: undefined,
	};
	const aboutGrace = {
		...aboutAda,
		_id: "rowOther",
		personId: "p2",
		personName: "Grace Hopper",
	};

	it("a row about the person whose card it is has no link; a row about someone else keeps one", () => {
		vi.mocked(useQuery).mockReturnValueOnce({
			data: () => [aboutAda, aboutGrace],
		} as never);
		renderLog(() => (
			<LogView
				source={{ subject: { person: "p1" as never, side: "by" } }}
			/>
		));
		expect(screen.queryByRole("link", { name: /Ada Lovelace/ })).toBeNull();
		expect(
			screen.getByRole("link", { name: /Grace Hopper/ })
		).toHaveAttribute("href", "/community?person=p2");
	});

	it("a row about the record whose sheet it is has no link", () => {
		vi.mocked(useQuery).mockReturnValueOnce({
			data: () => [
				{
					...perkRow("rowPerk", "Free coffee"),
					subject: { table: "perks", id: "a", exists: true },
				},
			],
		} as never);
		renderLog(() => (
			<LogView source={{ subject: { entity: "perks:a" } }} />
		));
		expect(screen.queryByRole("link")).toBeNull();
	});
});

describe("LogView opens a linked row through the router", () => {
	it("a click on a row about someone else navigates to their card", () => {
		vi.mocked(useQuery).mockReturnValueOnce({
			data: () => [
				{
					...perkRow("rowP", "Dinner"),
					kind: "application.scored",
					title: "Application scored",
					personId: "p2",
					personName: "Grace Hopper",
					label: undefined,
				},
			],
		} as never);
		renderLog(() => (
			<LogView
				source={{ subject: { person: "p1" as never, side: "by" } }}
			/>
		));
		fireEvent.click(screen.getByRole("link", { name: /Grace Hopper/ }));
		expect(navigate).toHaveBeenCalledWith("/community?person=p2");
	});
});

describe("LogView hands a linked row to the app's link opener", () => {
	it("a click on a row about someone else calls the provider's open, not the router", () => {
		const link = { open: vi.fn(), warm: vi.fn() } satisfies OpenLink;
		vi.mocked(useQuery).mockReturnValueOnce({
			data: () => [
				{
					...perkRow("rowP", "Dinner"),
					kind: "application.scored",
					title: "Application scored",
					personId: "p2",
					personName: "Grace Hopper",
					label: undefined,
				},
			],
		} as never);
		renderLog(() => (
			<OpenLinkContext.Provider value={link}>
				<LogView
					source={{ subject: { person: "p1" as never, side: "by" } }}
				/>
			</OpenLinkContext.Provider>
		));
		fireEvent.click(screen.getByRole("link", { name: /Grace Hopper/ }));
		expect(link.open).toHaveBeenCalledWith("/community?person=p2");
		expect(navigate).not.toHaveBeenCalled();
	});
});

describe("LogView shows both sides of a person", () => {
	const ADA = "p1";
	const GRACE = "p2";
	// Ada, the person whose card it is, is the actor of the first row and the
	// subject of the second. The third is a row by Ada about Grace.
	const byAdaAboutGrace = {
		...perkRow("by-ada", "Dinner"),
		kind: "application.scored",
		title: "Application scored",
		actorId: ADA,
		personId: GRACE,
		personName: "Grace Hopper",
		label: undefined,
		sides: ["by"],
	};
	const aboutAda = {
		...perkRow("about-ada", "Dinner"),
		kind: "application.scored",
		title: "Application scored",
		actorId: GRACE,
		personId: ADA,
		personName: "Ada Lovelace",
		label: undefined,
		sides: ["about"],
	};

	it("asks convex for the person's rows on both sides", () => {
		vi.mocked(useQuery).mockReturnValueOnce({ data: () => [] } as never);
		renderLog(() => (
			<LogView
				source={{ subject: { person: ADA as never, side: "both" } }}
			/>
		));
		const args = vi.mocked(useQuery).mock.calls.at(0)?.[1] as () => unknown;
		expect(args()).toEqual({ subject: { person: ADA, side: "both" } });
	});

	it("leads a row by the person about someone else with that someone's name, and not a row about the person", () => {
		vi.mocked(useQuery).mockReturnValueOnce({
			data: () => [byAdaAboutGrace, aboutAda],
		} as never);
		renderLog(() => (
			<LogView
				source={{ subject: { person: ADA as never, side: "both" } }}
			/>
		));
		expect(
			screen.getByText("Grace Hopper: Application scored")
		).toBeInTheDocument();
		expect(screen.getByText("Application scored")).toBeInTheDocument();
		expect(
			screen.queryByText("Ada Lovelace: Application scored")
		).toBeNull();
	});

	it("keeps a migrated row's address leading its title when it names no person", () => {
		const migrated = {
			...perkRow("migrated", "Dinner"),
			kind: "application.scored",
			title: "Application scored",
			actorId: undefined,
			personId: undefined,
			email: "old-address@example.com",
			label: undefined,
		};
		vi.mocked(useQuery).mockReturnValueOnce({
			data: () => [migrated],
		} as never);
		renderLog(() => (
			<LogView
				source={{ subject: { person: ADA as never, side: "both" } }}
			/>
		));
		expect(
			screen.getByText("old-address@example.com: Application scored")
		).toBeInTheDocument();
	});
});

const DAY = 1_800_000_000_000;
const DAY_MS = 86_400_000;

/** Opens or closes a day header the way a reader does: focus, then click. */
function press(element: HTMLElement): void {
	element.focus();
	fireEvent.click(element);
}

/** Each day header of the timeline, by its aria-expanded state. */
function dayHeaders(container: HTMLElement): HTMLElement[] {
	return Array.from(container.querySelectorAll("[aria-expanded]"));
}

describe("LogView collapsible days", () => {
	it("the whole log's day headers open and close their rows", async () => {
		vi.mocked(useFlooredLog).mockReturnValue(
			floored([
				perkRow("newer", "Newer row", DAY),
				perkRow("older", "Older row", DAY - 3 * DAY_MS),
			]) as never
		);
		const { container } = renderLog(() => (
			<LogView source={{ filter: {} }} />
		));
		const [first] = dayHeaders(container);
		expect(first).toHaveAttribute("aria-expanded", "true");
		press(first);
		await waitFor(() => {
			expect(first).toHaveAttribute("aria-expanded", "false");
		});
		expect(screen.queryByText("Newer row")).toBeNull();
		expect(screen.getByText("Older row")).toBeInTheDocument();
	});

	it("a collapsed day stays collapsed when the log refetches", async () => {
		const [list, setList] = createSignal([
			perkRow("newer", "Newer row", DAY),
			perkRow("older", "Older row", DAY - 3 * DAY_MS),
		]);
		vi.mocked(useFlooredLog).mockReturnValue({
			...floored([]),
			rows: list,
		});
		const { container } = renderLog(() => (
			<LogView source={{ filter: {} }} />
		));
		const [first] = dayHeaders(container);
		press(first);
		await waitFor(() => {
			expect(first).toHaveAttribute("aria-expanded", "false");
		});

		setList([
			perkRow("fresh", "Fresh row", DAY + 60_000),
			perkRow("newer", "Newer row", DAY),
			perkRow("older", "Older row", DAY - 3 * DAY_MS),
		]);
		expect(dayHeaders(container)[0]).toHaveAttribute(
			"aria-expanded",
			"false"
		);
		expect(screen.queryByText("Newer row")).toBeNull();
	});

	it("a subject's day headers collapse too", async () => {
		vi.mocked(useQuery).mockReturnValue({
			data: () => [
				perkRow("newer", "Newer row", DAY),
				perkRow("older", "Older row", DAY - 3 * DAY_MS),
			],
		} as never);
		const { container } = renderLog(() => (
			<LogView source={{ subject: { entity: "perks:a" } }} />
		));
		const [first] = dayHeaders(container);
		expect(first).toHaveAttribute("aria-expanded", "true");
		press(first);
		await waitFor(() => {
			expect(first).toHaveAttribute("aria-expanded", "false");
		});
	});

	it("search results have no day headers", () => {
		const { container } = renderLog(() => (
			<LogView source={{ filter: {}, q: "coffee" }} />
		));
		expect(dayHeaders(container)).toHaveLength(0);
	});
});

/** The floored log with rows the test can change, as a refloor does:
 *  the rows go undefined, then come back. */
function liveFloored(initial: unknown[] | undefined, canLoadMore = true) {
	const [rows, setRows] = createSignal<unknown[] | undefined>(initial);
	return {
		setRows,
		log: {
			rows,
			failed: () => false,
			canLoadMore: () => canLoadMore,
			loadingMore: () => false,
			loadMoreFailed: () => false,
			loadMore: vi.fn(() => Promise.resolve()),
		},
	};
}

/** The day headers, newest first: each is a button with its count. */
function dayToggles(): HTMLElement[] {
	return screen.getAllByRole("button", { name: /\(\d+\+?\)/ });
}

function closeFirstDay(): void {
	const header = dayToggles().at(0);
	if (!header) throw new Error("no day header");
	header.focus();
	fireEvent.click(header);
}

describe("LogView floor log: closed days", () => {
	const NEWER = 1_800_000_000_000;
	const OLDER = NEWER - 3 * 86_400_000;

	const twoDays = [
		{ ...perkRow("newer", "Newer row", NEWER) },
		{ ...perkRow("older", "Older row", OLDER) },
	];

	it("keeps a closed day closed when the floored rows refloor", async () => {
		const { log, setRows } = liveFloored(twoDays);
		vi.mocked(useFlooredLog).mockReturnValue(log as never);
		renderLog(() => <LogView source={{ filter: { module: "perks" } }} />);
		closeFirstDay();
		await waitFor(() => {
			expect(dayToggles()[0]).toHaveAttribute("aria-expanded", "false");
		});

		setRows(undefined);
		setRows(twoDays);

		expect(dayToggles()[0]).toHaveAttribute("aria-expanded", "false");
		expect(screen.queryByText("Newer row")).not.toBeInTheDocument();
	});

	it("starts every day open under a different filter", async () => {
		const { log } = liveFloored(twoDays);
		vi.mocked(useFlooredLog).mockReturnValue(log as never);
		const [source, setSource] = createSignal<LogSource>({
			filter: { module: "perks" },
		});
		renderLog(() => <LogView source={source()} />);
		closeFirstDay();
		await waitFor(() => {
			expect(dayToggles()[0]).toHaveAttribute("aria-expanded", "false");
		});

		setSource({ filter: { module: "events" } });

		expect(dayToggles()[0]).toHaveAttribute("aria-expanded", "true");
		expect(screen.getByText("Newer row")).toBeInTheDocument();
	});

	it("starts every day open again when the filter goes A to B and back to A", async () => {
		const { log } = liveFloored(twoDays);
		vi.mocked(useFlooredLog).mockReturnValue(log as never);
		const [source, setSource] = createSignal<LogSource>({
			filter: { module: "perks" },
		});
		renderLog(() => <LogView source={source()} />);
		closeFirstDay();
		await waitFor(() => {
			expect(dayToggles()[0]).toHaveAttribute("aria-expanded", "false");
		});

		setSource({ filter: { module: "events" } });
		setSource({ filter: { module: "perks" } });

		expect(dayToggles()[0]).toHaveAttribute("aria-expanded", "true");
		expect(screen.getByText("Newer row")).toBeInTheDocument();
	});

	it("starts every day open again on A after a day is closed under B", async () => {
		const { log } = liveFloored(twoDays);
		vi.mocked(useFlooredLog).mockReturnValue(log as never);
		const [source, setSource] = createSignal<LogSource>({
			filter: { module: "perks" },
		});
		renderLog(() => <LogView source={source()} />);
		setSource({ filter: { module: "events" } });
		closeFirstDay();
		await waitFor(() => {
			expect(dayToggles()[0]).toHaveAttribute("aria-expanded", "false");
		});

		setSource({ filter: { module: "perks" } });

		expect(dayToggles()[0]).toHaveAttribute("aria-expanded", "true");
		expect(screen.getByText("Newer row")).toBeInTheDocument();
	});

	it("keeps closed days when the same filter's keys come in another order", async () => {
		const { log } = liveFloored(twoDays);
		vi.mocked(useFlooredLog).mockReturnValue(log as never);
		const [source, setSource] = createSignal<LogSource>({
			filter: { module: "perks", actor: "person" },
		});
		renderLog(() => <LogView source={source()} />);
		closeFirstDay();
		await waitFor(() => {
			expect(dayToggles()[0]).toHaveAttribute("aria-expanded", "false");
		});

		setSource({ filter: { actor: "person", module: "perks" } });

		expect(dayToggles()[0]).toHaveAttribute("aria-expanded", "false");
	});

	it("reads the oldest day's count as (N+) while more can load", () => {
		const { log } = liveFloored(twoDays, true);
		vi.mocked(useFlooredLog).mockReturnValue(log as never);
		renderLog(() => <LogView source={{ filter: { module: "perks" } }} />);
		expect(dayToggles()[0]).toHaveTextContent("(1)");
		expect(dayToggles()[1]).toHaveTextContent("(1+)");
	});

	it("reads every day's count plainly once the whole log is loaded", () => {
		const { log } = liveFloored(twoDays, false);
		vi.mocked(useFlooredLog).mockReturnValue(log as never);
		renderLog(() => <LogView source={{ filter: { module: "perks" } }} />);
		expect(dayToggles()[1]).toHaveTextContent("(1)");
		expect(dayToggles()[1]?.textContent).not.toContain("+");
	});
});
