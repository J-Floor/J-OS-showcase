// @vitest-environment happy-dom
import { MemoryRouter, Route, createMemoryHistory } from "@solidjs/router";
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { AbilityProvider } from "../../lib/ability.tsx";

import {
	CliLoginPageRoute,
	loginScreenOf,
	type LoginDecision,
} from "./CliLoginPage.tsx";

const { page, decide, queryError, viewerFetch } = vi.hoisted(() => {
	const page: { value: unknown } = { value: undefined };
	const decide = vi.fn();
	const queryError: { value: unknown } = { value: undefined };
	const viewerFetch = vi.fn();
	return { page, decide, queryError, viewerFetch };
});

vi.mock("convex-solidjs", () => ({
	useQuery: () => ({
		data: () => page.value,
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
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	page.value = undefined;
	queryError.value = undefined;
	decide.mockReset();
	viewerFetch.mockReset();
});

function renderPage(role: "board" | "member", url = "/cli/login?code=abc") {
	const history = createMemoryHistory();
	history.set({ value: url });
	return render(() => (
		<MemoryRouter history={history}>
			<Route
				path="/cli/login"
				component={() => (
					<AbilityProvider role={role}>
						<CliLoginPageRoute noAccess={<p>no access</p>} />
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
		expect(screen.getByText("laptop.example.com")).toBeInTheDocument();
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
			screen.getByText(/^Can: what you can do as board/)
		).toHaveTextContent(
			"Cannot: door, Wi-Fi. Deletes, member emails and access changes still ask you."
		);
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
		expect(
			screen.getByText("Started at 11:00 · 0 s ago")
		).toBeInTheDocument();
	});

	test("the age ticks every second", async () => {
		page.value = loginPage({ createdAt: NOW - 3_000 });
		renderPage("board");
		await settle();
		expect(
			screen.getByText("Started at 10:59 · 3 s ago")
		).toBeInTheDocument();
		vi.advanceTimersByTime(4_000);
		await settle();
		expect(
			screen.getByText("Started at 10:59 · 7 s ago")
		).toBeInTheDocument();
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
		expect(
			screen.getByText("This code expired. Run jfloor login again.")
		).toBeInTheDocument();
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
			screen.getByText(/You are approving from Germany/)
		).toBeInTheDocument();
	});

	test("is hidden when they are in the same country", async () => {
		viewerIs("FR");
		page.value = loginPage({ country: "FR" });
		renderPage("board");
		await settle();
		expect(screen.queryByText("Different country")).toBeNull();
		expect(
			screen.getByText(/You are approving from France/)
		).toBeInTheDocument();
	});

	test("is hidden when the viewer's country is unknown", async () => {
		viewerIs(null);
		page.value = loginPage({ country: "FR" });
		renderPage("board");
		await settle();
		expect(screen.queryByText("Different country")).toBeNull();
		expect(
			screen.getByText(/You are approving from an unknown country/)
		).toBeInTheDocument();
	});

	test("is hidden when the login's country is unknown", async () => {
		viewerIs("DE");
		page.value = loginPage({ country: null });
		renderPage("board");
		await settle();
		expect(screen.queryByText("Different country")).toBeNull();
	});

	test("is hidden and the page still works when the whereami request fails", async () => {
		viewerFetch.mockRejectedValue(new Error("offline"));
		page.value = loginPage({ country: "FR" });
		renderPage("board");
		await settle();
		expect(screen.queryByText("Different country")).toBeNull();
		expect(
			screen.getByText(/You are approving from an unknown country/)
		).toBeInTheDocument();
		expect(
			screen.getByRole("button", { name: "Approve" })
		).toBeInTheDocument();
	});

	test("shows checking until the viewer's country settles", async () => {
		viewerFetch.mockReturnValue(new Promise(() => {}));
		page.value = loginPage({ country: "FR" });
		renderPage("board");
		await settle();
		expect(screen.getByText("checking…")).toBeInTheDocument();
		expect(screen.queryByText("Different country")).toBeNull();
	});

	test("the viewer's row is warning when the countries differ and neutral otherwise", async () => {
		viewerIs("DE");
		page.value = loginPage({ country: "FR" });
		renderPage("board");
		await settle();
		expect(
			screen
				.getByText(/You are approving from Germany/)
				.closest("[data-status]")
		).toHaveAttribute("data-status", "warning");
		cleanup();
		viewerIs("FR");
		page.value = loginPage({ country: "FR" });
		renderPage("board");
		await settle();
		expect(
			screen
				.getByText(/You are approving from France/)
				.closest("[data-status]")
		).toHaveAttribute("data-status", "neutral");
	});

	test("the whereami request has a five-second timeout signal", async () => {
		page.value = loginPage();
		renderPage("board");
		await settle();
		const init = viewerFetch.mock.calls[0]?.[1] as { signal: AbortSignal };
		expect(init.signal).toBeInstanceOf(AbortSignal);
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
		["approved", "Signed in. Go back to your terminal."],
		["used", "This code was already used."],
		["denied", "Denied. The CLI was not signed in."],
		["expired", "This code expired. Run jfloor login again."],
		["unknown", "Page not found."],
	])("state %s shows its message and no buttons", async (state, message) => {
		page.value = loginPage({ state });
		renderPage("board");
		await settle();
		expect(screen.getByText(message)).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
	});

	test("a request without a code is not found", async () => {
		renderPage("board", "/cli/login");
		await settle();
		expect(screen.getByText("Page not found.")).toBeInTheDocument();
	});

	test("a member who is not on the board gets the no-access fallback", async () => {
		page.value = loginPage();
		renderPage("member");
		await settle();
		expect(screen.getByText("no access")).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
	});

	test("a failed page read shows the load error", async () => {
		queryError.value = new Error("boom");
		renderPage("board");
		await settle();
		expect(
			screen.getByText(
				"Couldn’t load this request. Reload the page to try again."
			)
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
		expect(
			screen.getByText("Signed in. Go back to your terminal.")
		).toBeInTheDocument();
	});

	test.each<
		[
			buttonName: string,
			decision: string,
			answer: string,
			screenText: string,
		]
	>([
		["Approve", "approve", "used", "This code was already used."],
		["Deny", "deny", "approved", "Signed in. Go back to your terminal."],
		["Deny", "deny", "denied", "Denied. The CLI was not signed in."],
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
		expect(
			screen.getByText("This code expired. Run jfloor login again.")
		).toBeInTheDocument();
		expect(
			screen.queryByText("Signed in. Go back to your terminal.")
		).toBeNull();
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
