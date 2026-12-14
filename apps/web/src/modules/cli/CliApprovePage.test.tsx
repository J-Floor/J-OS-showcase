// @vitest-environment happy-dom
import { MemoryRouter, Route, createMemoryHistory } from "@solidjs/router";
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { AbilityProvider } from "../../lib/ability.tsx";

import { countdown, screenOf } from "./CliApprovePage.tsx";
import { UPDATE_APP_FOR_CHANGE } from "./cliCopy.ts";
import { CliHost } from "./CliHost.tsx";
import type { Decision } from "./decision.ts";

type ServerState = "pending" | "approved" | "done" | "denied" | "expired";

const { page, reads, decide, queryError, cardsLoad } = vi.hoisted(() => {
	const page: { value: unknown } = { value: undefined };
	const reads = { count: 0 };
	const decide = vi.fn();
	const queryError: { value: unknown } = { value: undefined };
	const cardsLoad = { fail: false };
	return { page, reads, decide, queryError, cardsLoad };
});

const { celebrate } = vi.hoisted(() => ({ celebrate: vi.fn() }));

vi.mock("../../lib/celebrate.ts", () => ({ celebrate }));

// Stand-in cards: one <dl> per record, its named fields in order, each old -> new where it changed.
// The card modules pin their own rows; this file pins the dialog around them.
vi.mock("./cards/index.ts", () => {
	type StubRecord = {
		values: Record<string, string>;
		before: Partial<Record<string, string>>;
		fields: "all" | readonly string[];
	};
	/** One record as a <dl>: the fields it names, each old -> new where it changed. */
	function renderRecord(command: string, record: StubRecord): HTMLElement {
		const root = document.createElement("div");
		root.dataset.card = command;
		const list = document.createElement("dl");
		const keys =
			record.fields === "all"
				? Object.keys(record.values)
				: record.fields;
		for (const key of keys) {
			const term = document.createElement("dt");
			term.textContent = key;
			const value = document.createElement("dd");
			const before = record.before[key];
			if (before !== undefined) {
				const old = document.createElement("s");
				old.textContent = before;
				const arrow = document.createElement("span");
				arrow.textContent = "→";
				value.append(old, arrow);
			}
			const current = document.createElement("span");
			current.textContent = record.values[key] ?? "";
			value.append(current);
			list.append(term, value);
		}
		root.append(list);
		return root;
	}
	function stub(command: string) {
		return (props: { record: StubRecord }) => (
			<>{renderRecord(command, props.record)}</>
		);
	}
	const commands = [
		"door.open",
		"tasks.create",
		"tasks.update",
		"tasks.remove",
		"events.create",
		"guests.set-access",
	];
	const cards = Object.fromEntries(
		commands.map((command) => [command, stub(command)])
	);
	return {
		loadCliCards: () =>
			cardsLoad.fail
				? Promise.reject(new Error("stale chunk"))
				: Promise.resolve(cards),
	};
});

vi.mock("convex-solidjs", () => ({
	useQuery: () => ({
		data: () => {
			reads.count += 1;
			return page.value;
		},
		error: () => queryError.value,
		isLoading: () => false,
	}),
	useMutation: () => ({ mutateAsync: decide }),
	useConvexClient: () => ({ query: () => new Promise(() => {}) }),
}));

/** Lets the mocked Convex promises and the call() chain run to the end. */
async function settle() {
	for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
}

/** 2026-12-12 10:00 UTC is 11:00 in Europe/Zurich (CET). */
const NOW = Date.UTC(2026, 11, 12, 10, 0, 0);
const FIVE_MINUTES = 5 * 60_000;
const LONG_NOTE = "x".repeat(40) + " the rest of a long note";

function approvalPage(overrides: Record<string, unknown> = {}) {
	return {
		createdAt: NOW,
		expiresAt: NOW + FIVE_MINUTES,
		state: "pending",
		hostname: "laptop.example.com",
		groups: [
			{
				command: "door.open",
				action: "open",
				entity: "door",
				effectLabel: "Notifies members",
				items: [
					{
						label: "Open the front door",
						effect: "Unlocks the door for a few seconds.",
						records: [
							{
								values: { door: "front", note: LONG_NOTE },
								before: {},
								names: {},
								fields: ["door", "note"],
							},
						],
					},
					{
						label: "Open the back door",
						effect: "Unlocks the door for a few seconds.",
						records: [
							{
								values: { door: "back", reason: "" },
								before: {},
								names: {},
								fields: ["door", "reason"],
							},
						],
					},
				],
			},
		],
		...overrides,
	};
}

beforeEach(() => {
	vi.useFakeTimers({ now: NOW });
});

afterEach(() => {
	celebrate.mockReset();
	cleanup();
	vi.useRealTimers();
	page.value = undefined;
	queryError.value = undefined;
	cardsLoad.fail = false;
	decide.mockReset();
});

async function renderPage(role: "board" | "member", url = "/?cliApprove=abc") {
	const history = createMemoryHistory();
	history.set({ value: url });
	const result = render(() => (
		<MemoryRouter history={history}>
			<Route
				path="/"
				component={() => (
					<AbilityProvider role={role}>
						<CliHost />
					</AbilityProvider>
				)}
			/>
		</MemoryRouter>
	));
	// The cards load before the page shows, so let that load finish.
	await settle();
	return result;
}

describe("pending", () => {
	test("shows the title, the asking host and time, and the countdown", async () => {
		page.value = approvalPage();
		await renderPage("board");
		expect(
			screen.getByRole("heading", {
				name: "Approve 2 changes",
			})
		).toBeInTheDocument();
		expect(
			screen.getByText(
				"Asked by your CLI on laptop.example.com at 11:00."
			)
		).toBeInTheDocument();
		// A batch carries no effect line in the banner; each section's Effect row
		// shows the group's short label instead.
		expect(
			screen.queryByText("Unlocks the door for a few seconds.")
		).not.toBeInTheDocument();
		expect(screen.getAllByText("Notifies members")).toHaveLength(2);
		expect(screen.getByText("Open the front door")).toBeInTheDocument();
		expect(
			screen.getByText("Expires in 5:00 (11:05).")
		).toBeInTheDocument();
	});

	test("one section per held item, headed by its label", async () => {
		page.value = approvalPage();
		await renderPage("board");
		expect(screen.getByText("Open the front door")).toBeInTheDocument();
		expect(screen.getByText("Open the back door")).toBeInTheDocument();
	});

	test("a single approval is titled by its item and states its effect in the banner", async () => {
		page.value = approvalPage({
			groups: [
				{
					command: "door.open",
					action: "open",
					entity: "door",
					effectLabel: "Notifies members",
					items: [
						{
							label: "Open the front door",
							effect: "Unlocks the door for a few seconds.",
							records: [
								{
									values: { door: "front" },
									before: {},
									names: {},
									fields: ["door"],
								},
							],
						},
					],
				},
			],
		});
		await renderPage("board");
		expect(
			screen.getByRole("heading", {
				name: "Open the front door",
			})
		).toBeInTheDocument();
		expect(
			screen.getByText("Unlocks the door for a few seconds.")
		).toBeInTheDocument();
		// One item: no Effect row, the banner carries the effect.
		expect(screen.queryByText("Effect")).not.toBeInTheDocument();
		expect(
			screen.getByRole("button", { name: "Approve" })
		).toBeInTheDocument();
	});

	test("shows every argument key and value of both items", async () => {
		page.value = approvalPage();
		await renderPage("board");
		expect(screen.getByText("front")).toBeInTheDocument();
		expect(screen.getByText("back")).toBeInTheDocument();
		expect(screen.getAllByText("door")).toHaveLength(2);
		expect(screen.getByText("note")).toBeInTheDocument();
		expect(screen.getByText("reason")).toBeInTheDocument();
		expect(screen.getByText(LONG_NOTE)).toBeInTheDocument();
	});

	test("the sheet opens focused on its panel, with no field focused", async () => {
		page.value = approvalPage();
		await renderPage("board");
		// Ark moves focus after a frame: run the timers, then compare identity
		// (a failed element comparison prints the whole page, so check a boolean).
		vi.advanceTimersByTime(100);
		const panel = document.querySelector('[role="dialog"]');
		expect(panel !== null && document.activeElement === panel).toBe(true);
	});

	test("the sheet hugs its content instead of the full sheet height", async () => {
		page.value = approvalPage();
		await renderPage("board");
		const panel = document.querySelector('[role="dialog"]');
		expect(panel?.hasAttribute("data-hugs-content")).toBe(true);
	});

	test("says 'Asked by your CLI at' when the host is not known", async () => {
		page.value = approvalPage({ hostname: null });
		await renderPage("board");
		expect(
			screen.getByText("Asked by your CLI at 11:00.")
		).toBeInTheDocument();
	});

	test("the countdown ticks every second on the clock, not the server", async () => {
		page.value = approvalPage();
		await renderPage("board");
		vi.advanceTimersByTime(1000);
		expect(
			screen.getByText(/Expires in 4:59 \(11:05\)/)
		).toBeInTheDocument();
		vi.advanceTimersByTime(59_000);
		expect(
			screen.getByText(/Expires in 4:00 \(11:05\)/)
		).toBeInTheDocument();
	});

	test("at 0:00 it shows Expired without a server change", async () => {
		page.value = approvalPage();
		await renderPage("board");
		vi.advanceTimersByTime(FIVE_MINUTES);
		expect(screen.getByText("This request expired.")).toBeInTheDocument();
		expect(
			screen.getByText(
				"Nothing changed. Ask your agent to run the command again for a new link."
			)
		).toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: /Approve all/ })
		).not.toBeInTheDocument();
	});

	test("a rejected card load shows the error end state, not a throw", async () => {
		cardsLoad.fail = true;
		page.value = approvalPage();
		await renderPage("board");
		expect(
			screen.getByText("Couldn’t load this request.")
		).toBeInTheDocument();
	});

	test("a query error shows the error, not a loading screen", async () => {
		queryError.value = new Error("boom");
		await renderPage("board");
		expect(
			screen.getByText("Couldn’t load this request.")
		).toBeInTheDocument();
		expect(
			screen.getByText("Reload the page to try again.")
		).toBeInTheDocument();
	});

	test("approve calls decide with approve and shows the server's Approved", async () => {
		page.value = approvalPage();
		decide.mockResolvedValue({ state: "approved" });
		await renderPage("board");
		fireEvent.click(screen.getByRole("button", { name: "Approve 2" }));
		await settle();
		expect(
			screen.getByText("Approved. Your CLI is running it.")
		).toBeInTheDocument();
		expect(decide).toHaveBeenCalledWith({ id: "abc", decision: "approve" });
		expect(
			screen.getByText("Go back to your terminal.")
		).toBeInTheDocument();
	});

	test("deny calls decide with deny and shows the server's Denied", async () => {
		page.value = approvalPage();
		decide.mockResolvedValue({ state: "denied" });
		await renderPage("board");
		fireEvent.click(screen.getByRole("button", { name: "Deny all" }));
		await settle();
		expect(
			screen.getByText("Denied. Nothing changed.")
		).toBeInTheDocument();
		expect(decide).toHaveBeenCalledWith({ id: "abc", decision: "deny" });
	});

	test("Approve that the server answers as expired shows Expired", async () => {
		page.value = approvalPage();
		decide.mockResolvedValue({ state: "expired" });
		await renderPage("board");
		fireEvent.click(screen.getByRole("button", { name: "Approve 2" }));
		await settle();
		expect(screen.getByText("This request expired.")).toBeInTheDocument();
		expect(
			screen.queryByText("Approved. Your CLI is running it.")
		).not.toBeInTheDocument();
	});

	test("Deny that the server answers as approved shows Approved", async () => {
		page.value = approvalPage();
		decide.mockResolvedValue({ state: "approved" });
		await renderPage("board");
		fireEvent.click(screen.getByRole("button", { name: "Deny all" }));
		await settle();
		expect(
			screen.getByText("Approved. Your CLI is running it.")
		).toBeInTheDocument();
		expect(
			screen.queryByText("Denied. Nothing changed.")
		).not.toBeInTheDocument();
	});

	test("decide answered null (not the owner) shows Page not found", async () => {
		page.value = approvalPage();
		decide.mockResolvedValue(null);
		await renderPage("board");
		fireEvent.click(screen.getByRole("button", { name: "Deny all" }));
		await settle();
		expect(screen.getByText("Page not found.")).toBeInTheDocument();
	});

	test("a failed decision shows the error and leaves the buttons usable", async () => {
		page.value = approvalPage();
		decide.mockRejectedValue(new Error("boom"));
		await renderPage("board");
		fireEvent.click(screen.getByRole("button", { name: "Approve 2" }));
		await settle();
		expect(
			screen.getByText("Couldn’t send your decision. Try again.")
		).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Approve 2" })).toBeEnabled();
	});
});

describe("end states from the server", () => {
	test("a denial reads neutral, not as an error; an approval reads success", async () => {
		page.value = approvalPage({ state: "denied" });
		await renderPage("board");
		expect(
			document.querySelector('[data-status="neutral"]')
		).not.toBeNull();
		expect(document.querySelector('[data-status="error"]')).toBeNull();
		cleanup();
		page.value = approvalPage({ state: "approved" });
		await renderPage("board");
		expect(
			document.querySelector('[data-status="success"]')
		).not.toBeNull();
	});

	test.each([
		["approved", "Approved. Your CLI is running it."],
		["done", "Approved. Your CLI is running it."],
		["denied", "Denied. Nothing changed."],
		["expired", "This request expired."],
	])("state %s shows its end screen", async (state, heading) => {
		page.value = approvalPage({ state });
		await renderPage("board");
		expect(screen.getByText(heading)).toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: /Approve all/ })
		).not.toBeInTheDocument();
	});

	test("an unknown id shows Page not found", async () => {
		page.value = null;
		await renderPage("board");
		expect(screen.getByText("Page not found.")).toBeInTheDocument();
	});

	test("a member without the Cli permission gets no access", async () => {
		page.value = approvalPage();
		await renderPage("member");
		expect(
			screen.getByText(
				"Only board members and admins can approve CLI requests"
			)
		).toBeInTheDocument();
		expect(screen.queryByText("Approve 2 changes")).toBeNull();
	});
});

describe("countdown", () => {
	test.each([
		[FIVE_MINUTES, "5:00"],
		[61_000, "1:01"],
		[9_000, "0:09"],
		[0, "0:00"],
		[-5, "0:00"],
	])("%i ms reads %s", (remaining, text) => {
		expect(countdown(remaining)).toBe(text);
	});
});

describe("screenOf", () => {
	const pending = { state: "pending", expiresAt: 100 } as const;
	const open: Decision<ServerState> = { kind: "open" };
	test.each([
		[undefined, open, 0, "loading"],
		[null, open, 0, "notFound"],
		[pending, open, 99, "pending"],
		[pending, open, 100, "expired"],
		[{ ...pending, state: "done" }, open, 0, "approved"],
		[{ ...pending, state: "denied" }, open, 0, "denied"],
		[pending, { kind: "answered", state: "expired" }, 0, "expired"],
		[pending, { kind: "answered", state: "approved" }, 0, "approved"],
		[pending, { kind: "answered", state: "denied" }, 0, "denied"],
		[pending, { kind: "answered", state: null }, 0, "notFound"],
		[undefined, { kind: "answered", state: "approved" }, 0, "approved"],
		[
			{ ...pending, state: "denied" },
			{ kind: "answered", state: "approved" },
			0,
			"denied",
		],
		[
			{ ...pending, state: "expired" },
			{ kind: "answered", state: "approved" },
			0,
			"expired",
		],
	] as const)("page %#", (page, decision, now, expected) => {
		expect(
			screenOf(page as never, decision as Decision<ServerState>, now)
		).toBe(expected);
	});
});

describe("confetti", () => {
	test("fires once when the server answers approved", async () => {
		page.value = approvalPage();
		decide.mockResolvedValue({ state: "approved" });
		await renderPage("board");
		fireEvent.click(screen.getByRole("button", { name: "Approve 2" }));
		await settle();
		expect(celebrate).toHaveBeenCalledTimes(1);
	});

	test("does not fire on a denial", async () => {
		page.value = approvalPage();
		decide.mockResolvedValue({ state: "denied" });
		await renderPage("board");
		fireEvent.click(screen.getByRole("button", { name: "Deny all" }));
		await settle();
		expect(
			screen.getByText("Denied. Nothing changed.")
		).toBeInTheDocument();
		expect(celebrate).not.toHaveBeenCalled();
	});

	test("does not fire while the send is still pending", async () => {
		page.value = approvalPage();
		decide.mockReturnValue(new Promise(() => {}));
		await renderPage("board");
		fireEvent.click(screen.getByRole("button", { name: "Approve 2" }));
		await settle();
		expect(decide).toHaveBeenCalledTimes(1);
		expect(celebrate).not.toHaveBeenCalled();
	});

	test("does not fire again when the page refetches after approval", async () => {
		page.value = approvalPage();
		decide.mockResolvedValue({ state: "approved" });
		await renderPage("board");
		fireEvent.click(screen.getByRole("button", { name: "Approve 2" }));
		await settle();
		expect(celebrate).toHaveBeenCalledTimes(1);
		const readsBefore = reads.count;
		page.value = approvalPage({
			state: "approved",
			title: "Approved on another tab",
		});
		vi.advanceTimersByTime(1_000);
		await settle();
		expect(reads.count).toBeGreaterThan(readsBefore);
		expect(
			screen.getByText("Approved. Your CLI is running it.")
		).toBeInTheDocument();
		expect(celebrate).toHaveBeenCalledTimes(1);
	});

	test("does not fire when the send is rejected", async () => {
		page.value = approvalPage();
		decide.mockRejectedValue(new Error("network down"));
		await renderPage("board");
		fireEvent.click(screen.getByRole("button", { name: "Approve 2" }));
		await settle();
		expect(
			screen.getByText("Couldn’t send your decision. Try again.")
		).toBeInTheDocument();
		expect(celebrate).not.toHaveBeenCalled();
	});
});

describe("single approval", () => {
	test("the lead names the action and entity, and the effect is the declared phrase", async () => {
		page.value = approvalPage({
			groups: [
				{
					command: "tasks.create",
					action: "create",
					entity: "task",
					effectLabel: "Notifies the assignee",
					items: [
						{
							label: "Check the fire extinguishers",
							effect: "Approving it notifies the assignee.",
							records: [
								{
									values: {
										title: "Check the fire extinguishers",
									},
									before: {},
									names: {},
									fields: "all",
								},
							],
						},
					],
				},
			],
		});
		await renderPage("board");
		expect(
			screen.getByText("Your CLI wants to create this task")
		).toBeInTheDocument();
		expect(
			screen.getByText("Approving it notifies the assignee.")
		).toBeInTheDocument();
		// One record, one card, and no batch Effect row.
		expect(
			document.querySelectorAll('[data-card="tasks.create"]')
		).toHaveLength(1);
		expect(screen.queryByText("Effect")).not.toBeInTheDocument();
	});

	test("the task card sits under the banner, with the record label as the header", async () => {
		page.value = approvalPage({
			groups: [
				{
					command: "tasks.create",
					action: "create",
					entity: "task",
					effectLabel: "Notifies the assignee",
					items: [
						{
							label: "Check the fire extinguishers",
							effect: "Approving it notifies the assignee.",
							records: [
								{
									values: {
										title: "Check the fire extinguishers",
										status: "backlog",
									},
									before: {},
									names: {},
									fields: "all",
								},
							],
						},
					],
				},
			],
		});
		await renderPage("board");
		const header = screen.getByRole("heading", {
			name: "Check the fire extinguishers",
		});
		const banner = screen.getByText("Your CLI wants to create this task");
		const card = document.querySelector('[data-card="tasks.create"]');
		expect(card).not.toBeNull();
		expect(
			banner.compareDocumentPosition(card as Node) &
				Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();
		expect(
			header.compareDocumentPosition(card as Node) &
				Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();
		expect(card?.querySelector("dt")?.textContent).toBe("title");
	});
});

/** The batch heading that holds a record's label. */
function headingOf(label: string): HTMLElement | null {
	return screen.getByText(label, { selector: "strong" }).parentElement;
}

function batchPage() {
	return approvalPage({
		groups: [
			{
				command: "events.create",
				action: "create",
				entity: "event",
				effectLabel: "Notifies members",
				items: [
					{
						label: "CLI test evening",
						effect: "",
						records: [
							{
								values: {
									startsAtLocal: "Thu 17 Dec 18:00",
								},
								before: {},
								names: {},
								fields: ["startsAtLocal"],
							},
						],
					},
				],
			},
			{
				command: "tasks.remove",
				action: "delete",
				entity: "task",
				effectLabel: "Deletes permanently",
				items: [
					{
						label: "Check the fire extinguishers",
						effect: "",
						records: [
							{
								values: { dueDate: "31 Dec 2026" },
								before: {},
								names: {},
								fields: ["dueDate"],
							},
						],
					},
				],
			},
			{
				command: "guests.set-access",
				action: "change",
				entity: "access",
				effectLabel: "Changes access",
				items: [
					{
						label: "Jonas Example (guest)",
						effect: "",
						records: [
							{
								values: { accessUntil: "15 Dec 2026" },
								before: { accessUntil: "31 Dec 2026" },
								names: {},
								fields: ["accessUntil"],
							},
						],
					},
				],
			},
		],
	});
}

describe("batch of three", () => {
	test("shows three sections, each headed by its action, entity and label", async () => {
		page.value = batchPage();
		await renderPage("board");
		expect(
			screen.getByRole("heading", { name: "Approve 3 changes" })
		).toBeInTheDocument();
		// The label is its own bold element; the action's capital comes from CSS, so the text is lowercase.
		expect(headingOf("CLI test evening")).toHaveTextContent(
			"create event · CLI test evening"
		);
		expect(headingOf("Check the fire extinguishers")).toHaveTextContent(
			"delete task · Check the fire extinguishers"
		);
		expect(headingOf("Jonas Example (guest)")).toHaveTextContent(
			"change access · Jonas Example (guest)"
		);
	});

	test("each section shows only its record's declared fields", async () => {
		page.value = batchPage();
		await renderPage("board");
		const cards = document.querySelectorAll("[data-card]");
		expect(cards).toHaveLength(3);
		expect(cards[0]?.querySelectorAll("dt")).toHaveLength(1);
		expect(cards[0]?.querySelector("dt")?.textContent).toBe(
			"startsAtLocal"
		);
		expect(cards[1]?.querySelector("dt")?.textContent).toBe("dueDate");
	});

	test("an update shows its old value struck through, then the new one", async () => {
		page.value = batchPage();
		await renderPage("board");
		const access = document.querySelector(
			'[data-card="guests.set-access"]'
		);
		expect(access?.querySelector("s")).toHaveTextContent("31 Dec 2026");
		// The arrow, then the new value.
		const parts = access?.querySelectorAll("dd > span") ?? [];
		expect(parts[parts.length - 1]).toHaveTextContent("15 Dec 2026");
	});

	test("each section ends with an Effect row in the warning text", async () => {
		page.value = batchPage();
		await renderPage("board");
		expect(screen.getAllByText("Effect")).toHaveLength(3);
		// Each section: its heading's chevron, then a body whose last row is the Effect row.
		expect(screen.getAllByText("expand_less")).toHaveLength(3);
		const sections = document.querySelectorAll("section");
		expect(sections).toHaveLength(3);
		for (const section of sections) {
			const body = section.lastElementChild;
			expect(body?.lastElementChild).toHaveTextContent("Effect");
		}
		expect(screen.getByText("Notifies members")).toBeInTheDocument();
		expect(screen.getByText("Deletes permanently")).toBeInTheDocument();
		expect(screen.getByText("Changes access")).toBeInTheDocument();
	});

	test("the footer reads Deny all and Approve 3", async () => {
		page.value = batchPage();
		await renderPage("board");
		expect(
			screen.getByRole("button", { name: "Deny all" })
		).toBeInTheDocument();
		expect(
			screen.getByRole("button", { name: "Approve 3" })
		).toBeInTheDocument();
	});
});

describe("clock ticks", () => {
	test("a card keeps its DOM node when the clock ticks", async () => {
		page.value = approvalPage();
		await renderPage("board");
		const card = document.querySelector('[data-card="door.open"]');
		expect(card).not.toBeNull();
		vi.advanceTimersByTime(3_000);
		// The clock moved: the countdown reads 4:57, yet the card is the same node.
		expect(
			screen.getByText("Expires in 4:57 (11:05).")
		).toBeInTheDocument();
		expect(document.querySelector('[data-card="door.open"]')).toBe(card);
	});

	test("a command this build has no card for reads as an update prompt, not a crash", async () => {
		page.value = approvalPage({
			groups: [
				{
					command: "future.command",
					action: "open",
					entity: "door",
					effectLabel: "Notifies members",
					items: [
						{
							label: "Open the vault",
							effect: "Unlocks the vault.",
							records: [
								{
									values: { door: "vault" },
									before: {},
									names: {},
									fields: ["door"],
								},
							],
						},
					],
				},
			],
		});
		await renderPage("board");
		expect(
			screen.getByRole("heading", { name: "Open the vault" })
		).toBeInTheDocument();
		expect(screen.getByText(UPDATE_APP_FOR_CHANGE)).toBeInTheDocument();
	});
});
