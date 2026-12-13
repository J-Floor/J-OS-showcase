// @vitest-environment happy-dom
import { MemoryRouter, Route, createMemoryHistory } from "@solidjs/router";
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { AbilityProvider } from "../../lib/ability.tsx";

import { CliApprovePageRoute, countdown, screenOf } from "./CliApprovePage.tsx";
import type { Decision } from "./decision.ts";

type ServerState = "pending" | "approved" | "done" | "denied" | "expired";

const { page, reads, decide, queryError } = vi.hoisted(() => {
	const page: { value: unknown } = { value: undefined };
	const reads = { count: 0 };
	const decide = vi.fn();
	const queryError: { value: unknown } = { value: undefined };
	return { page, reads, decide, queryError };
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
		title: "Approve 2 command-line actions?",
		createdAt: NOW,
		expiresAt: NOW + FIVE_MINUTES,
		state: "pending",
		hostname: "laptop.example.com",
		groups: [
			{
				command: "door.open",
				describe: "Open a door",
				effect: "Unlocks the door for a few seconds.",
				items: [
					{
						label: "Open the front door",
						args: [
							{ key: "door", value: "front", isLong: false },
							{ key: "note", value: LONG_NOTE, isLong: true },
						],
					},
					{
						label: "Open the back door",
						args: [
							{ key: "door", value: "back", isLong: false },
							{ key: "reason", value: "", isLong: false },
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
	decide.mockReset();
});

function renderPage(role: "board" | "member", url = "/cli/approve?id=abc") {
	const history = createMemoryHistory();
	history.set({ value: url });
	return render(() => (
		<MemoryRouter history={history}>
			<Route
				path="/cli/approve"
				component={() => (
					<AbilityProvider role={role}>
						<CliApprovePageRoute noAccess={<p>no access</p>} />
					</AbilityProvider>
				)}
			/>
		</MemoryRouter>
	));
}

describe("pending", () => {
	test("shows the title, the asking host and time, and the countdown", () => {
		page.value = approvalPage();
		renderPage("board");
		expect(
			screen.getByRole("heading", {
				name: "Approve 2 command-line actions?",
			})
		).toBeInTheDocument();
		expect(
			screen.getByText(
				"Asked by your CLI on laptop.example.com at 11:00 · expires in 5:00 (11:05)"
			)
		).toBeInTheDocument();
		expect(
			screen.getByText("Unlocks the door for a few seconds.")
		).toBeInTheDocument();
		expect(screen.getByText("Open the front door")).toBeInTheDocument();
		expect(screen.getByText("Open the back door")).toBeInTheDocument();
		expect(
			screen.getByText(
				"All or nothing. Did your agent not mean this? Deny, then check what it read."
			)
		).toBeInTheDocument();
	});

	test("shows the command id next to each group's description", () => {
		page.value = approvalPage();
		renderPage("board");
		expect(screen.getByText("Open a door")).toBeInTheDocument();
		expect(screen.getByText("door.open")).toBeInTheDocument();
	});

	test("shows every argument key and value of both items", () => {
		page.value = approvalPage();
		renderPage("board");
		expect(screen.getByText("front")).toBeInTheDocument();
		expect(screen.getByText("back")).toBeInTheDocument();
		expect(screen.getAllByText("door")).toHaveLength(2);
		expect(screen.getByText("note")).toBeInTheDocument();
		expect(screen.getByText("reason")).toBeInTheDocument();
		expect(screen.getByText(LONG_NOTE)).toBeInTheDocument();
	});

	test("an empty value reads as a muted (empty) placeholder", () => {
		page.value = approvalPage();
		renderPage("board");
		expect(screen.getByText("(empty)").tagName).toBe("SPAN");
	});

	test("values are isolated with bdi so bidi characters cannot reorder text", () => {
		page.value = approvalPage();
		renderPage("board");
		expect(screen.getByText("front").tagName).toBe("BDI");
	});

	test("the full long value is in the DOM once expanded", () => {
		page.value = approvalPage();
		renderPage("board");
		fireEvent.click(screen.getByRole("button", { name: "More of note" }));
		expect(screen.getByText(LONG_NOTE)).toBeInTheDocument();
	});

	test("says 'Asked by your CLI at' when the host is not known", () => {
		page.value = approvalPage({ hostname: null });
		renderPage("board");
		expect(
			screen.getByText(
				/^Asked by your CLI at 11:00 · expires in 5:00 \(11:05\)$/
			)
		).toBeInTheDocument();
	});

	test("the countdown ticks every second on the clock, not the server", () => {
		page.value = approvalPage();
		renderPage("board");
		vi.advanceTimersByTime(1000);
		expect(
			screen.getByText(/expires in 4:59 \(11:05\)/)
		).toBeInTheDocument();
		vi.advanceTimersByTime(59_000);
		expect(
			screen.getByText(/expires in 4:00 \(11:05\)/)
		).toBeInTheDocument();
	});

	test("at 0:00 it shows Expired without a server change", () => {
		page.value = approvalPage();
		renderPage("board");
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

	test("a long argument is collapsed and its toggle controls the value", () => {
		page.value = approvalPage();
		renderPage("board");
		const toggle = screen.getByRole("button", { name: "More of note" });
		expect(toggle).toHaveAttribute("aria-expanded", "false");
		const valueId = toggle.getAttribute("aria-controls");
		expect(valueId).toBeTruthy();
		expect(document.getElementById(valueId ?? "")).toHaveTextContent(
			LONG_NOTE
		);
		fireEvent.click(toggle);
		expect(
			screen.getByRole("button", { name: "Less of note" })
		).toHaveAttribute("aria-expanded", "true");
	});

	test("a short argument has no toggle", () => {
		page.value = approvalPage();
		renderPage("board");
		expect(
			screen.queryByRole("button", { name: /of door$/ })
		).not.toBeInTheDocument();
	});

	test("a query error shows the error, not a loading screen", () => {
		queryError.value = new Error("boom");
		renderPage("board");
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
		renderPage("board");
		fireEvent.click(screen.getByRole("button", { name: "Approve all 2" }));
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
		renderPage("board");
		fireEvent.click(screen.getByRole("button", { name: "Deny" }));
		await settle();
		expect(
			screen.getByText("Denied. Nothing changed.")
		).toBeInTheDocument();
		expect(decide).toHaveBeenCalledWith({ id: "abc", decision: "deny" });
	});

	test("Approve that the server answers as expired shows Expired", async () => {
		page.value = approvalPage();
		decide.mockResolvedValue({ state: "expired" });
		renderPage("board");
		fireEvent.click(screen.getByRole("button", { name: "Approve all 2" }));
		await settle();
		expect(screen.getByText("This request expired.")).toBeInTheDocument();
		expect(
			screen.queryByText("Approved. Your CLI is running it.")
		).not.toBeInTheDocument();
	});

	test("Deny that the server answers as approved shows Approved", async () => {
		page.value = approvalPage();
		decide.mockResolvedValue({ state: "approved" });
		renderPage("board");
		fireEvent.click(screen.getByRole("button", { name: "Deny" }));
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
		renderPage("board");
		fireEvent.click(screen.getByRole("button", { name: "Deny" }));
		await settle();
		expect(screen.getByText("Page not found.")).toBeInTheDocument();
	});

	test("a failed decision shows the error and leaves the buttons usable", async () => {
		page.value = approvalPage();
		decide.mockRejectedValue(new Error("boom"));
		renderPage("board");
		fireEvent.click(screen.getByRole("button", { name: "Approve all 2" }));
		await settle();
		expect(
			screen.getByText("Couldn’t send your decision. Try again.")
		).toBeInTheDocument();
		expect(
			screen.getByRole("button", { name: "Approve all 2" })
		).toBeEnabled();
	});
});

describe("end states from the server", () => {
	test.each([
		["approved", "Approved. Your CLI is running it."],
		["done", "Approved. Your CLI is running it."],
		["denied", "Denied. Nothing changed."],
		["expired", "This request expired."],
	])("state %s shows its end screen", (state, heading) => {
		page.value = approvalPage({ state });
		renderPage("board");
		expect(screen.getByText(heading)).toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: /Approve all/ })
		).not.toBeInTheDocument();
	});

	test("an unknown id shows Page not found", () => {
		page.value = null;
		renderPage("board");
		expect(screen.getByText("Page not found.")).toBeInTheDocument();
	});

	test("a member without the Cli permission gets no access", () => {
		page.value = approvalPage();
		renderPage("member");
		expect(screen.getByText("no access")).toBeInTheDocument();
		expect(
			screen.queryByText("Approve 2 command-line actions?")
		).toBeNull();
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
		renderPage("board");
		fireEvent.click(screen.getByRole("button", { name: "Approve all 2" }));
		await settle();
		expect(celebrate).toHaveBeenCalledTimes(1);
	});

	test("does not fire on a denial", async () => {
		page.value = approvalPage();
		decide.mockResolvedValue({ state: "denied" });
		renderPage("board");
		fireEvent.click(screen.getByRole("button", { name: "Deny" }));
		await settle();
		expect(
			screen.getByText("Denied. Nothing changed.")
		).toBeInTheDocument();
		expect(celebrate).not.toHaveBeenCalled();
	});

	test("does not fire while the send is still pending", async () => {
		page.value = approvalPage();
		decide.mockReturnValue(new Promise(() => {}));
		renderPage("board");
		fireEvent.click(screen.getByRole("button", { name: "Approve all 2" }));
		await settle();
		expect(decide).toHaveBeenCalledTimes(1);
		expect(celebrate).not.toHaveBeenCalled();
	});

	test("does not fire again when the page refetches after approval", async () => {
		page.value = approvalPage();
		decide.mockResolvedValue({ state: "approved" });
		renderPage("board");
		fireEvent.click(screen.getByRole("button", { name: "Approve all 2" }));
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
		renderPage("board");
		fireEvent.click(screen.getByRole("button", { name: "Approve all 2" }));
		await settle();
		expect(
			screen.getByText("Couldn’t send your decision. Try again.")
		).toBeInTheDocument();
		expect(celebrate).not.toHaveBeenCalled();
	});
});
