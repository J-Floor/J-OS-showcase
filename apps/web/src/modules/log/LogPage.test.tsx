// @vitest-environment happy-dom
import {
	createMemoryHistory,
	MemoryRouter,
	Route,
	useLocation,
} from "@solidjs/router";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import { getFunctionName } from "convex/server";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const fixtures = vi.hoisted(() => ({
	members: [] as
		| { _id: string; firstName: string; lastName: string }[]
		| undefined,
	label: "Roof Party" as string | null,
	/** When set, the members roster reads this accessor, so a test can make
	 *  it arrive after the page. */
	membersSignal: undefined as
		| (() =>
				| { _id: string; firstName: string; lastName: string }[]
				| undefined)
		| undefined,
}));

vi.mock("../../shared/log/LogView.tsx", async () => {
	const { createRenderEffect } = await import("solid-js");
	return {
		// Stands in for the log: it writes its props out so a test can read them.
		LogView: (props: { source: unknown; selectedId?: string }) => {
			const element = document.createElement("div");
			element.dataset.testid = "log-view";
			createRenderEffect(() => {
				element.textContent = JSON.stringify({
					source: props.source,
					selectedId: props.selectedId,
				});
			});
			return element;
		},
	};
});

// The page reads the rosters and the entity's label through useQuery.
vi.mock("../../shared/data/useQuery.ts", () => ({
	useQuery: (query: unknown): { data: () => unknown } => ({
		data: (): unknown => {
			const name = getFunctionName(query as never);
			if (name.includes("entityLabel")) return fixtures.label;
			if (name.includes("listGuests")) return [];
			return fixtures.membersSignal
				? fixtures.membersSignal()
				: fixtures.members;
		},
	}),
}));

import { AbilityProvider, Can, type Role } from "../../lib/ability.tsx";
import { fromOfDay, toOfDay } from "../../shared/log/logModel.ts";

import { LogPage } from "./LogPage.tsx";

import { logModule } from "./index.ts";

const ANA = {
	_id: "pppppppppppppppppppppppppppppppp",
	firstName: "Ana",
	lastName: "Lee",
};

beforeEach(() => {
	fixtures.members = [ANA];
	fixtures.label = "Roof Party";
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	fixtures.membersSignal = undefined;
});

function Probe() {
	const location = useLocation();
	return (
		<pre data-testid="url">{`${location.pathname}${location.search}`}</pre>
	);
}

function renderAt(path: string, role: Role = "board") {
	const history = createMemoryHistory();
	history.set({ value: path, replace: true });
	return render(() => (
		<MemoryRouter history={history}>
			<Route
				path="*"
				component={() => (
					<AbilityProvider role={role}>
						<LogPage />
						<Probe />
					</AbilityProvider>
				)}
			/>
		</MemoryRouter>
	));
}

function url(): string | null {
	return screen.getByTestId("url").textContent;
}

type ViewSource = {
	source: { filter: Record<string, unknown>; q?: string };
};

function viewSource(): ViewSource {
	return JSON.parse(screen.getByTestId("log-view").textContent) as ViewSource;
}

function pageItem(name: string): HTMLElement {
	return screen.getByRole("radio", { name });
}

function chipNames(isPressed: boolean): (string | null)[] {
	return screen
		.queryAllByRole("button", { pressed: isPressed })
		.map((chip) => chip.textContent);
}

test("a page pick pushes page to the URL, and its tasks page has no chips", async () => {
	renderAt("/log");
	fireEvent.click(pageItem("Tasks"));
	await waitFor(() => {
		expect(url()).toBe("/log?page=tasks");
	});
	expect(chipNames(false)).toEqual([]);
});

test("picking Space shows Door, Wi-Fi and TV as chips, all off", async () => {
	renderAt("/log");
	fireEvent.click(pageItem("Space"));
	await waitFor(() => {
		expect(chipNames(false)).toEqual(["Door", "Wi-Fi", "TV"]);
	});
	expect(chipNames(true)).toEqual([]);
});

test("pressing a chip sets module, and pressing it again clears it", async () => {
	renderAt("/log?page=space");
	fireEvent.click(screen.getByRole("button", { name: "Door" }));
	await waitFor(() => {
		expect(url()).toBe("/log?page=space&module=door");
	});
	expect(chipNames(true)).toEqual(["Door"]);
	fireEvent.click(screen.getByRole("button", { name: "Door" }));
	await waitFor(() => {
		expect(url()).toBe("/log?page=space");
	});
});

test("picking another page clears the module", async () => {
	renderAt("/log?page=space&module=door");
	fireEvent.click(pageItem("Community"));
	await waitFor(() => {
		expect(url()).toBe("/log?page=community");
	});
});

test("All clears the page and the module", async () => {
	renderAt("/log?page=space&module=door");
	fireEvent.click(pageItem("All"));
	await waitFor(() => {
		expect(url()).toBe("/log");
	});
});

test("switching from Space to System swaps the chips", async () => {
	renderAt("/log?page=space");
	fireEvent.click(pageItem("System"));
	await waitFor(() => {
		expect(chipNames(false)).toEqual(["CLI", "Jobs"]);
	});
	expect(screen.queryByRole("button", { name: "Door" })).toBeNull();
});

test("a module-only link shows its page picked and its chip on", () => {
	renderAt("/log?module=tv");
	expect(pageItem("Space")).toBeChecked();
	expect(chipNames(true)).toEqual(["TV"]);
});

test("a search writes q after the pause and turns the view into a search", async () => {
	vi.useFakeTimers();
	renderAt("/log");
	fireEvent.input(screen.getByRole("searchbox"), {
		target: { value: "hello" },
	});
	// Right after typing, the URL has not moved yet.
	expect(url()).toBe("/log");
	await vi.advanceTimersByTimeAsync(300);
	expect(url()).toBe("/log?q=hello");
	expect(viewSource().source.q).toBe("hello");
});

test("a trailing space is kept while the URL catches up", async () => {
	vi.useFakeTimers();
	renderAt("/log");
	const box = screen.getByRole<HTMLInputElement>("searchbox");
	fireEvent.input(box, { target: { value: "roof " } });
	await vi.advanceTimersByTimeAsync(300);
	expect(url()).toBe("/log?q=roof");
	fireEvent.input(box, { target: { value: "roof party" } });
	await vi.advanceTimersByTimeAsync(300);
	expect(box.value).toBe("roof party");
	expect(url()).toMatch(/q=roof(\+|%20)party/);
});

test("search mode shows the notice; Clear search drops q only", async () => {
	renderAt("/log?q=hi&entity=events%3Ae1");
	expect(
		screen.getByText("Entity and date filters are off while searching")
	).toBeInTheDocument();
	fireEvent.click(screen.getByText("Clear search"));
	await waitFor(() => {
		expect(url()).toBe("/log?entity=events%3Ae1");
	});
});

test("the entity chip names the entity and its Clear drops entity", async () => {
	renderAt("/log?module=tasks&entity=events%3Ae1");
	expect(screen.getByText("Roof Party")).toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "Clear filter" }));
	await waitFor(() => {
		expect(url()).toBe("/log?page=tasks&module=tasks");
	});
});

test("the person chip names the person, stays in search mode, and Clear drops person", async () => {
	renderAt("/log?q=hi&person=pppppppppppppppppppppppppppppppp");
	// The name also sits in the actor picker's options, so look for any match.
	expect(screen.getAllByText("Ana Lee").length).toBeGreaterThan(0);
	fireEvent.click(screen.getByRole("button", { name: "Clear filter" }));
	await waitFor(() => {
		expect(url()).toBe("/log?q=hi");
	});
});

function actorBox(): HTMLInputElement {
	return screen.getByRole<HTMLInputElement>("combobox", { name: "Actor" });
}

test("the actor picker shows the URL's actor, even one missing from the roster", () => {
	renderAt("/log?actor=pppppppppppppppppppppppppppppppp");
	expect(actorBox()).toHaveValue("Ana Lee");
	cleanup();
	renderAt("/log?actor=gggggggggggggggggggggggggggggggg");
	expect(actorBox()).toHaveValue("Unlisted person");
});

test("an actor the link names shows by name once the roster arrives, never as Unlisted", async () => {
	const [members, setMembers] = createSignal<
		{ _id: string; firstName: string; lastName: string }[] | undefined
	>(undefined);
	fixtures.membersSignal = members;
	renderAt("/log?actor=pppppppppppppppppppppppppppppppp");
	expect(actorBox()).not.toHaveValue("Unlisted person");
	setMembers([ANA]);
	fixtures.membersSignal = undefined;
	await waitFor(() => {
		expect(actorBox()).toHaveValue("Ana Lee");
	});
});

test("the actor picker shows Anyone when no actor is set", () => {
	renderAt("/log");
	expect(actorBox()).toHaveValue("");
	expect(actorBox()).toHaveAttribute("placeholder", "Anyone");
});

test("typing in the actor picker filters the people, and a pick writes actor", async () => {
	fixtures.members = [ANA, { _id: "p2", firstName: "Bea", lastName: "Park" }];
	renderAt("/log");
	fireEvent.click(actorBox());
	fireEvent.input(actorBox(), { target: { value: "bea" } });
	await waitFor(() => {
		expect(
			screen.getAllByRole("option").map((option) => option.textContent)
		).toEqual(["Bea Park"]);
	});
	fireEvent.click(screen.getByRole("option", { name: "Bea Park" }));
	await waitFor(() => {
		expect(url()).toBe("/log?actor=p2");
	});
});

test("the actor picker says it is loading people, then No one matches once the roster is in", async () => {
	const [members, setMembers] = createSignal<
		{ _id: string; firstName: string; lastName: string }[] | undefined
	>(undefined);
	fixtures.membersSignal = members;
	renderAt("/log");
	fireEvent.click(actorBox());
	expect(await screen.findByText("Loading people…")).toBeInTheDocument();
	expect(screen.queryByText("No one matches")).toBeNull();
	setMembers([ANA]);
	fixtures.membersSignal = undefined;
	await screen.findByRole("option", { name: "Ana Lee" });
	fireEvent.input(actorBox(), { target: { value: "zzz" } });
	expect(await screen.findByText("No one matches")).toBeInTheDocument();
	expect(screen.queryByText("Loading people…")).toBeNull();
});

test("the actor picker's clear control drops actor back to Anyone", async () => {
	renderAt("/log?actor=pppppppppppppppppppppppppppppppp");
	fireEvent.click(screen.getByRole("button", { name: "Clear value" }));
	await waitFor(() => {
		expect(url()).toBe("/log");
	});
});

test("from and to reach the log as the day's epochs", () => {
	const from = fromOfDay("2026-03-05");
	const to = toOfDay("2026-03-07");
	renderAt(`/log?from=${from}&to=${to}`);
	expect(viewSource().source.filter).toMatchObject({ from, to });
});

test("a To before From shows the inline message and no log", () => {
	renderAt(
		`/log?from=${fromOfDay("2026-03-10")}&to=${toOfDay("2026-03-05")}`
	);
	expect(
		screen.getByText(/The To date is before the From date/)
	).toBeInTheDocument();
	expect(screen.queryByTestId("log-view")).toBeNull();
});

test("the view receives the URL's entry as its selected row", () => {
	renderAt("/log?entry=row1");
	expect(viewSource()).toMatchObject({ selectedId: "row1" });
});

test("a From date committed in the picker writes from into the URL", async () => {
	const { container } = renderAt("/log");
	const segment = container.querySelector<HTMLElement>(
		'[data-part="segment"][data-editable]'
	);
	if (!segment) throw new Error("no editable date segment");
	segment.focus();
	fireEvent.paste(segment, {
		clipboardData: {
			getData: () => "2026-03-05",
		} as unknown as DataTransfer,
	});
	fireEvent.keyDown(document.activeElement ?? segment, { key: "Enter" });
	await waitFor(() => {
		expect(url()).toContain(`from=${fromOfDay("2026-03-05")}`);
	});
});

test("the Log route is gated on the Log subject: a member gets no page", () => {
	render(() => (
		<AbilityProvider role="member">
			<Can I="view" the={logModule.subject} fallback={<p>No access</p>}>
				<p>Log page</p>
			</Can>
		</AbilityProvider>
	));
	expect(screen.getByText("No access")).toBeInTheDocument();
	expect(screen.queryByText("Log page")).toBeNull();
});
