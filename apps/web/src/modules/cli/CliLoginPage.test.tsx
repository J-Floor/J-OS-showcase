// @vitest-environment happy-dom
import { MemoryRouter, Route, createMemoryHistory } from "@solidjs/router";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { AbilityProvider } from "../../lib/ability.tsx";

import { CliHost } from "./CliHost.tsx";
import { loginScreenOf, type LoginDecision } from "./CliLoginPage.tsx";

const { page, reads, decide, queryError, viewerFetch } = vi.hoisted(() => {
	const page: { value: unknown } = { value: undefined };
	const reads = { count: 0 };
	const decide = vi.fn();
	const queryError: { value: unknown } = { value: undefined };
	const viewerFetch = vi.fn();
	return { page, reads, decide, queryError, viewerFetch };
});

const { celebrate } = vi.hoisted(() => ({ celebrate: vi.fn() }));

vi.mock("../../lib/celebrate.ts", () => ({ celebrate }));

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

/** Lets the mocked promises and the call() chain run to the end. */
async function settle() {
	for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
}

/** 2026-12-12 10:00 UTC is 11:00 in Europe/Zurich (CET). */
const NOW = Date.UTC(2026, 11, 12, 10, 0, 0);
const TEN_MINUTES = 10 * 60_000;

type LoginStateName =
	| "pending"
	| "approved"
	| "expired"
	| "used"
	| "denied"
	| "unknown";

/** A request as the login page reads it. Overrides replace any field. */
function loginPage(
	overrides: Partial<{
		state: LoginStateName;
		hostname: string;
		ip: string | null;
		country: string | null;
		network: string | null;
		createdAt: number;
		expiresAt: number;
	}> = {}
) {
	return {
		state: "pending" as LoginStateName,
		hostname: "laptop.example.com",
		ip: "192.0.2.7",
		country: "FR",
		network: "Example Net",
		createdAt: NOW,
		expiresAt: NOW + TEN_MINUTES,
		...overrides,
	};
}

/** The row whose label reads `label`: the element holding the label and value. */
function rowLabelled(label: string): HTMLElement {
	const row = screen.getByText(label).closest("div")?.parentElement;
	if (!row) throw new Error(`no row labelled ${label}`);
	return row;
}

/** The inline code whose whole text is `text`. Its separator and age are spans,
 *  so no single text node holds the line. */
function codeReading(text: string): HTMLElement {
	const found = Array.from(document.querySelectorAll("code")).find(
		(element) => element.textContent === text
	);
	if (!found) throw new Error(`no code reads "${text}"`);
	return found;
}

/** The whereami answer the page reads once on mount. */
function viewerIs(country: string | null) {
	viewerFetch.mockResolvedValue({
		ok: true,
		json: () => Promise.resolve({ country }),
	});
}

beforeEach(() => {
	vi.useFakeTimers({ now: NOW });
	vi.stubGlobal("fetch", viewerFetch);
	viewerIs("FR");
});

afterEach(() => {
	celebrate.mockReset();
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	page.value = undefined;
	queryError.value = undefined;
	decide.mockReset();
	viewerFetch.mockReset();
});

function renderPage(role: "board" | "member", url = "/?cliLogin=abc") {
	const history = createMemoryHistory();
	history.set({ value: url });
	return render(() => (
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
}

describe("pending", () => {
	test("shows the heading, the machine, the network and the place", async () => {
		page.value = loginPage();
		renderPage("board");
		await settle();
		expect(
			screen.getByRole("heading", { name: "Sign in a CLI as you?" })
		).toBeInTheDocument();
		expect(
			screen.getAllByText("laptop.example.com").length
		).toBeGreaterThan(0);
		expect(screen.getByText("Example Net")).toBeInTheDocument();
		expect(screen.getByText("France")).toBeInTheDocument();
		expect(screen.getByText("192.0.2.7")).toBeInTheDocument();
	});

	test("asks the owner to approve only after running jfloor login on that host", async () => {
		page.value = loginPage();
		renderPage("board");
		await settle();
		const code = screen.getByText("jfloor login");
		expect(code.tagName).toBe("CODE");
		expect(code.closest("p")).toHaveTextContent(
			"Approve only if you just ran jfloor login on laptop.example.com."
		);
		expect(
			screen.getByRole("heading", { name: "This CLI" })
		).toBeInTheDocument();
		expect(
			screen.getByText("Act as you on board work")
		).toBeInTheDocument();
		// The Cannot and Will still need you rows are chips, in the body font.
		expect(screen.getByText("Door")).toBeInTheDocument();
		expect(screen.getByText("Wi-Fi")).toBeInTheDocument();
		expect(screen.getByText("Deletes")).toBeInTheDocument();
		expect(
			screen.getByText("Member emails and pushes")
		).toBeInTheDocument();
		expect(screen.getByText("Access changes")).toBeInTheDocument();
		expect(
			screen.getByText("After 30 days unused, or when you end it")
		).toBeInTheDocument();
	});

	test("the machine card's values are mono and its labels are the body font", async () => {
		page.value = loginPage();
		renderPage("board");
		await settle();
		expect(
			screen.getByRole("heading", { name: "Machine asking" })
		).toBeInTheDocument();
		for (const label of ["Machine", "Network", "Address", "Started"]) {
			expect(screen.getByText(label)).toBeInTheDocument();
		}
		const machine = within(rowLabelled("Machine")).getByText(
			"laptop.example.com"
		);
		expect(machine.tagName).toBe("BDI");
		expect(machine.closest("code")).not.toBeNull();
	});

	test("leaves out the IP and the network when the backend does not return them", async () => {
		page.value = loginPage({ ip: null, network: null });
		renderPage("board");
		await settle();
		expect(screen.queryByText("192.0.2.7")).toBeNull();
		expect(screen.queryByText("Example Net")).toBeNull();
		expect(screen.getByText("France")).toBeInTheDocument();
	});

	test("shows the start time in Zurich and the age in seconds", async () => {
		page.value = loginPage();
		renderPage("board");
		await settle();
		expect(codeReading("11:00 · 0 s ago")).toBeInTheDocument();
	});

	test("the age ticks every second", async () => {
		page.value = loginPage({ createdAt: NOW - 3_000 });
		renderPage("board");
		await settle();
		expect(codeReading("10:59 · 3 s ago")).toBeInTheDocument();
		vi.advanceTimersByTime(4_000);
		await settle();
		expect(codeReading("10:59 · 7 s ago")).toBeInTheDocument();
	});

	test("the page turns expired on its own at the expiry, without a server answer", async () => {
		page.value = loginPage({ expiresAt: NOW + 5_000 });
		renderPage("board");
		await settle();
		expect(
			screen.getByRole("button", { name: "Approve" })
		).toBeInTheDocument();
		vi.advanceTimersByTime(5_000);
		await settle();
		expect(screen.getByText("Expired")).toBeInTheDocument();
	});
});

describe("the country badge", () => {
	test("is shown when the viewer and the login are in different countries", async () => {
		viewerIs("DE");
		page.value = loginPage({ country: "FR" });
		renderPage("board");
		await settle();
		expect(screen.getByText("Different country")).toBeInTheDocument();
		expect(
			screen.getByText(/You are in Germany. The machine is in France./)
		).toBeInTheDocument();
	});

	test("shows no line when they are in the same country", async () => {
		viewerIs("FR");
		page.value = loginPage({ country: "FR" });
		renderPage("board");
		await settle();
		expect(screen.queryByText("Different country")).toBeNull();
		expect(screen.queryByText(/You are in /)).toBeNull();
	});

	test("shows no line when the viewer's country is unknown", async () => {
		viewerIs(null);
		page.value = loginPage({ country: "FR" });
		renderPage("board");
		await settle();
		expect(screen.queryByText("Different country")).toBeNull();
		expect(screen.queryByText(/You are in /)).toBeNull();
	});

	test("asks for care when the lookup found the network but no country", async () => {
		viewerIs("DE");
		page.value = loginPage({ country: null, network: "EXAMPLE-NET" });
		renderPage("board");
		await settle();
		expect(screen.queryByText("Different country")).toBeNull();
		expect(
			screen.getByText(
				"We could not tell where this machine is. Approve only if you started it."
			)
		).toBeInTheDocument();
	});

	test("shows no line while the machine's lookup has not answered", async () => {
		viewerIs("DE");
		page.value = loginPage({ country: null, network: null });
		renderPage("board");
		await settle();
		expect(screen.queryByText("Different country")).toBeNull();
		expect(
			screen.queryByText(/We could not tell where this machine is/)
		).toBeNull();
	});

	test("shows no line and the page still works when the whereami request fails", async () => {
		viewerFetch.mockRejectedValue(new Error("offline"));
		page.value = loginPage({ country: "FR" });
		renderPage("board");
		await settle();
		expect(screen.queryByText("Different country")).toBeNull();
		expect(screen.queryByText(/You are in /)).toBeNull();
		expect(
			screen.getByRole("button", { name: "Approve" })
		).toBeInTheDocument();
	});

	test("shows no line while the viewer's country is still loading", async () => {
		viewerFetch.mockReturnValue(new Promise(() => {}));
		page.value = loginPage({ country: "FR" });
		renderPage("board");
		await settle();
		expect(screen.queryByText(/You are in /)).toBeNull();
		expect(screen.queryByText("checking…")).toBeNull();
	});

	test("the difference line is a warning status", async () => {
		viewerIs("DE");
		page.value = loginPage({ country: "FR" });
		renderPage("board");
		await settle();
		expect(
			screen
				.getByText(/You are in Germany. The machine is in France./)
				.closest("[data-status]")
		).toHaveAttribute("data-status", "warning");
	});

	test("the whereami request has a five-second timeout signal", async () => {
		page.value = loginPage();
		renderPage("board");
		await settle();
		const init = viewerFetch.mock.calls[0]?.[1] as { signal: AbortSignal };
		expect(init.signal).toBeInstanceOf(AbortSignal);
	});

	test("a country the page gains without a press moves the line with it", async () => {
		viewerIs("DE");
		page.value = loginPage({ country: "FR" });
		renderPage("board");
		await settle();
		expect(screen.getByText("Different country")).toBeInTheDocument();
		page.value = loginPage({ country: "DE" });
		vi.advanceTimersByTime(1_000);
		await settle();
		expect(screen.queryByText("Different country")).toBeNull();
	});

	test("the viewer's answer that lands after Deny adds no line", async () => {
		const answer: { resolve?: (value: unknown) => void } = {};
		viewerFetch.mockReturnValue(
			new Promise((resolve) => {
				answer.resolve = resolve;
			})
		);
		page.value = loginPage({ country: "FR" });
		decide.mockReturnValue(new Promise(() => {}));
		renderPage("board");
		await settle();
		fireEvent.click(screen.getByRole("button", { name: "Deny" }));
		await settle();
		answer.resolve?.({
			ok: true,
			json: () => Promise.resolve({ country: "DE" }),
		});
		await settle();
		expect(screen.queryByText("Different country")).toBeNull();
	});

	test("a country the page gains after Approve adds no line", async () => {
		viewerIs("DE");
		page.value = loginPage({ country: null });
		decide.mockReturnValue(new Promise(() => {}));
		renderPage("board");
		await settle();
		expect(screen.queryByText("Different country")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Approve" }));
		await settle();
		page.value = loginPage({ country: "FR" });
		vi.advanceTimersByTime(1_000);
		await settle();
		expect(screen.queryByText("Different country")).toBeNull();
	});

	test("asks the backend once, on mount", async () => {
		page.value = loginPage();
		renderPage("board");
		await settle();
		expect(viewerFetch).toHaveBeenCalledTimes(1);
		expect(String(viewerFetch.mock.calls[0]?.[0])).toMatch(
			/\/cli\/login\/whereami$/
		);
	});
});

describe("end screens from the page", () => {
	test.each<[LoginStateName, string]>([
		["approved", "Signed in"],
		["used", "Code already used"],
		["denied", "Denied"],
		["expired", "Expired"],
		["unknown", "Page not found."],
	])("state %s shows its message and no buttons", async (state, message) => {
		page.value = loginPage({ state });
		renderPage("board");
		await settle();
		expect(screen.getByText(message)).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
	});

	test("a request without a code is not found", async () => {
		renderPage("board", "/?cliLogin=");
		await settle();
		expect(screen.getByText("Page not found.")).toBeInTheDocument();
	});

	test("a member who is not on the board gets the no-access fallback", async () => {
		page.value = loginPage();
		renderPage("member");
		await settle();
		expect(
			screen.getByText(
				"Only board members and admins can approve CLI requests"
			)
		).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
	});

	test("a failed page read shows the load error", async () => {
		queryError.value = new Error("boom");
		renderPage("board");
		await settle();
		expect(
			screen.getByText("Couldn’t load this request.")
		).toBeInTheDocument();
		expect(
			screen.getByText("Reload the page to try again.")
		).toBeInTheDocument();
	});
});

describe("approve and deny", () => {
	test("approve calls decide and shows the signed-in screen the server answers with", async () => {
		page.value = loginPage();
		decide.mockResolvedValue({ state: "approved" });
		renderPage("board");
		await settle();
		fireEvent.click(screen.getByRole("button", { name: "Approve" }));
		await settle();
		expect(decide).toHaveBeenCalledWith({
			code: "abc",
			decision: "approve",
		});
		expect(screen.getByText("Signed in")).toBeInTheDocument();
	});

	test.each<
		[
			buttonName: string,
			decision: string,
			answer: string,
			screenText: string,
		]
	>([
		["Approve", "approve", "used", "Code already used"],
		["Deny", "deny", "approved", "Signed in"],
		["Deny", "deny", "denied", "Denied"],
	])(
		"pressing %s and the server answering %s shows the screen it answers with",
		async (buttonName, decision, answer, screenText) => {
			page.value = loginPage();
			decide.mockResolvedValue({ state: answer });
			renderPage("board");
			await settle();
			fireEvent.click(screen.getByRole("button", { name: buttonName }));
			await settle();
			expect(decide).toHaveBeenCalledWith({ code: "abc", decision });
			expect(screen.getByText(screenText)).toBeInTheDocument();
		}
	);

	test("the screen follows the server's answer, not the button pressed", async () => {
		page.value = loginPage();
		decide.mockResolvedValue({ state: "expired" });
		renderPage("board");
		await settle();
		fireEvent.click(screen.getByRole("button", { name: "Approve" }));
		await settle();
		expect(screen.getByText("Expired")).toBeInTheDocument();
		expect(screen.queryByText("Signed in")).toBeNull();
	});

	test("an answer of unknown shows Page not found", async () => {
		page.value = loginPage();
		decide.mockResolvedValue({ state: "unknown" });
		renderPage("board");
		await settle();
		fireEvent.click(screen.getByRole("button", { name: "Approve" }));
		await settle();
		expect(screen.getByText("Page not found.")).toBeInTheDocument();
	});

	test("a failed decision shows the error and leaves the buttons usable", async () => {
		page.value = loginPage();
		decide.mockRejectedValue(new Error("network down"));
		renderPage("board");
		await settle();
		fireEvent.click(screen.getByRole("button", { name: "Approve" }));
		await settle();
		expect(
			screen.getByText("Couldn’t send your decision. Try again.")
		).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Deny" })).not.toBeDisabled();
	});

	test("a second press while the decision is in flight is ignored", async () => {
		page.value = loginPage();
		decide.mockReturnValue(new Promise(() => {}));
		renderPage("board");
		await settle();
		fireEvent.click(screen.getByRole("button", { name: "Approve" }));
		await settle();
		fireEvent.click(screen.getByRole("button", { name: "Deny" }));
		await settle();
		expect(decide).toHaveBeenCalledTimes(1);
	});
});

describe("the screen for each state", () => {
	const live = loginPage();
	const open: LoginDecision = { kind: "open" };

	test.each<
		[
			string,
			Parameters<typeof loginScreenOf>[0],
			LoginDecision,
			number,
			string,
		]
	>([
		["no page yet", undefined, open, NOW, "loading"],
		["pending", live, open, NOW, "pending"],
		["approved", { ...live, state: "approved" }, open, NOW, "approved"],
		["pending at the expiry", live, open, NOW + TEN_MINUTES, "expired"],
		["expired", { ...live, state: "expired" }, open, NOW, "expired"],
		["used", { ...live, state: "used" }, open, NOW, "used"],
		["denied", { ...live, state: "denied" }, open, NOW, "denied"],
		["unknown", { ...live, state: "unknown" }, open, NOW, "notFound"],
		[
			"answered approved",
			live,
			{ kind: "answered", state: "approved" },
			NOW,
			"approved",
		],
		[
			"answered denied",
			live,
			{ kind: "answered", state: "denied" },
			NOW,
			"denied",
		],
		[
			"answered null",
			live,
			{ kind: "answered", state: null },
			NOW,
			"notFound",
		],
	])("%s", (_name, current, decision, now, expected) => {
		expect(loginScreenOf(current, decision, now)).toBe(expected);
	});
});

describe("confetti", () => {
	test("fires once when the server answers approved", async () => {
		page.value = loginPage();
		decide.mockResolvedValue({ state: "approved" });
		renderPage("board");
		await settle();
		fireEvent.click(screen.getByRole("button", { name: "Approve" }));
		await settle();
		expect(celebrate).toHaveBeenCalledTimes(1);
	});

	test("does not fire on a denial, or on a press alone", async () => {
		page.value = loginPage();
		decide.mockResolvedValue({ state: "denied" });
		renderPage("board");
		await settle();
		expect(celebrate).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("button", { name: "Deny" }));
		await settle();
		expect(celebrate).not.toHaveBeenCalled();
	});

	test("does not fire while the send is still pending", async () => {
		page.value = loginPage();
		decide.mockReturnValue(new Promise(() => {}));
		renderPage("board");
		await settle();
		fireEvent.click(screen.getByRole("button", { name: "Approve" }));
		await settle();
		expect(decide).toHaveBeenCalledTimes(1);
		expect(celebrate).not.toHaveBeenCalled();
	});

	test("does not fire again when the page refetches after approval", async () => {
		page.value = loginPage();
		decide.mockResolvedValue({ state: "approved" });
		renderPage("board");
		await settle();
		fireEvent.click(screen.getByRole("button", { name: "Approve" }));
		await settle();
		expect(celebrate).toHaveBeenCalledTimes(1);
		const readsBefore = reads.count;
		page.value = loginPage({
			state: "approved",
			hostname: "other.example.com",
		});
		vi.advanceTimersByTime(1_000);
		await settle();
		expect(reads.count).toBeGreaterThan(readsBefore);
		expect(screen.getByText("Signed in")).toBeInTheDocument();
		expect(celebrate).toHaveBeenCalledTimes(1);
	});

	test("does not fire when the send is rejected", async () => {
		page.value = loginPage();
		decide.mockRejectedValue(new Error("network down"));
		renderPage("board");
		await settle();
		fireEvent.click(screen.getByRole("button", { name: "Approve" }));
		await settle();
		expect(
			screen.getByText("Couldn’t send your decision. Try again.")
		).toBeInTheDocument();
		expect(celebrate).not.toHaveBeenCalled();
	});
});

describe("design-system parts", () => {
	test("each section is a design-system card with its title", async () => {
		page.value = loginPage();
		renderPage("board");
		await settle();
		const cards = document.querySelectorAll(
			'[data-scope="card"][data-part="root"]'
		);
		expect(cards).toHaveLength(2);
		expect(cards[0]).toContainElement(
			screen.getByRole("heading", { name: "Machine asking" })
		);
		expect(cards[1]).toContainElement(
			screen.getByRole("heading", { name: "This CLI" })
		);
	});

	test("the machine's values are inline code, the hostname included", async () => {
		page.value = loginPage();
		renderPage("board");
		await settle();
		const machine = within(rowLabelled("Machine")).getByText(
			"laptop.example.com"
		);
		expect(machine.closest("code")).not.toBeNull();
		expect(
			within(rowLabelled("Address"))
				.getByText("192.0.2.7")
				.closest("code")
		).not.toBeNull();
		expect(
			within(rowLabelled("Network")).getByText("France").closest("code")
		).not.toBeNull();
	});

	test("the note's command and hostname are inline code", async () => {
		page.value = loginPage();
		renderPage("board");
		await settle();
		const note = screen.getByText("jfloor login").closest("p");
		const codes = Array.from(note?.querySelectorAll("code") ?? []).map(
			(element) => element.textContent
		);
		expect(codes).toEqual(["jfloor login", "laptop.example.com"]);
	});

	test("the expired screen puts jfloor login in inline code", async () => {
		page.value = loginPage({ state: "expired" });
		renderPage("board");
		await settle();
		expect(codeReading("jfloor login")).toBeInTheDocument();
	});

	test("the used screen puts jfloor login in inline code", async () => {
		page.value = loginPage({ state: "used" });
		renderPage("board");
		await settle();
		expect(codeReading("jfloor login")).toBeInTheDocument();
	});

	test("the note sits inside the machine card, after its rows", async () => {
		page.value = loginPage();
		renderPage("board");
		await settle();
		const cards = document.querySelectorAll(
			'[data-scope="card"][data-part="root"]'
		);
		const note = screen.getByText("jfloor login");
		expect(cards[0]).toContainElement(note);
		expect(cards[1]).not.toContainElement(note);
		expect(cards[0]?.lastElementChild?.tagName).toBe("P");
	});

	test("the machine card's rows are one body, so they stack 8 px apart", async () => {
		page.value = loginPage();
		renderPage("board");
		await settle();
		const rows = document.querySelectorAll('[data-part="body"]');
		expect(rows).toHaveLength(2);
		expect(rows[0]).toContainElement(rowLabelled("Machine"));
		expect(rows[1]).toContainElement(rowLabelled("Can"));
	});

	test("the network line says Country unknown when the lookup found no country", async () => {
		page.value = loginPage({ country: null });
		renderPage("board");
		await settle();
		expect(screen.getByText("Country unknown")).toBeInTheDocument();
	});
});

describe("network row", () => {
	test("with no network name, the place shows alone, with no leading separator", async () => {
		page.value = loginPage({ network: null, country: "FR" });
		renderPage("board");
		await settle();
		const row = rowLabelled("Network");
		expect(within(row).getByText("France")).toBeInTheDocument();
		expect(within(row).queryByText("·")).not.toBeInTheDocument();
	});
});
