// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, expect, test, vi } from "vitest";

import {
	everyToolbarHoldsAControl,
	renderAs,
} from "../../../test-stubs/renderAs.tsx";
import {
	OpenLinkContext,
	type OpenLink,
} from "../../shared/entity/openLink.tsx";
import { RULES_SEARCH_LABEL } from "../../shared/rules/rulesContent.ts";

import { SpacePage } from "./SpacePage.tsx";

// Stub out convex-solidjs so cards using useAction, useQuery, or useMutation
// render without a ConvexProvider. CountdownCard (on the Access tab) and
// WifiCard use useQuery; DiagnosticsTab's LockHealthCard resolves an action
// via mutateAsync; WifiCard also fires a useMutation on open.
// `people.getCurrentPerson` (UnlockCard, CountdownCard) returns `me.value`;
// every other query stays loading. `undefined` = still loading.
const { me, doorHealthCalls } = vi.hoisted(() => {
	const me: { value: Record<string, unknown> | undefined } = {
		value: undefined,
	};
	return { me, doorHealthCalls: { count: 0 } };
});

vi.mock("convex-solidjs", async () => {
	const { getFunctionName } = await import("convex/server");
	return {
		useAction: (reference: Parameters<typeof getFunctionName>[0]) => ({
			mutate: () => Promise.reject(new Error("unused")),
			mutateAsync: () => {
				if (getFunctionName(reference) === "doorHealth:doorHealth")
					doorHealthCalls.count++;
				return Promise.resolve();
			},
			isLoading: () => false,
			data: () => {},
			error: () => {},
		}),
		useQuery: (reference: Parameters<typeof getFunctionName>[0]) => ({
			data: () =>
				getFunctionName(reference) === "people:getCurrentPerson"
					? me.value
					: undefined,
			error: () => {},
			isLoading: () => false,
		}),
		useMutation: () => ({
			mutateAsync: () => Promise.resolve(null),
		}),
		// DiagnosticsTab's door log reads its floor one-shot; never resolving
		// keeps the log loading, which these tests do not look at.
		useConvexClient: () => ({ query: () => new Promise(() => {}) }),
	};
});

// The door keys fetch a presence token; it is not the thing under test.
vi.mock("./presence.ts", async () => {
	const { ok } = await import("neverthrow");
	return { fetchPresenceToken: () => Promise.resolve(ok(null)) };
});

afterEach(() => {
	cleanup();
	me.value = undefined;
	doorHealthCalls.count = 0;
});

/** The activity log in the Diagnostics tab opens links through the shell's
 *  link opener; this page has none mounted, so a no-op stands in for it. */
const noopLink: OpenLink = { open: () => {}, warm: () => {} };

function renderSpace(role: "member" | "board" | "staff", url = "/") {
	return renderAs(
		role,
		() => (
			<OpenLinkContext.Provider value={noopLink}>
				<SpacePage />
			</OpenLinkContext.Provider>
		),
		{ at: url }
	);
}

// MemoryRouter is required because SpacePage now uses useSearchParams to keep
// the active tab in the URL. AbilityProvider is required because WifiCard
// (on the Access tab) calls useAbility(), which throws without one.
test("renders the Access and Rules tabs (no empty Live tab)", () => {
	renderSpace("member");
	expect(screen.getByRole("tab", { name: "Access" })).toBeInTheDocument();
	expect(screen.getByRole("tab", { name: "Rules" })).toBeInTheDocument();
	expect(screen.queryByRole("tab", { name: "Live" })).not.toBeInTheDocument();
	expect(
		screen.queryByRole("tab", { name: "Diagnostics" })
	).not.toBeInTheDocument();
});

test("a member with door access sees the Doors card on the Access tab", () => {
	me.value = { tier: "member", stage: "active", stageSince: 0 };
	renderSpace("member");
	expect(screen.getByText("Doors")).toBeInTheDocument();
});

test("a member the board shut out sees no Doors card", () => {
	me.value = {
		tier: "member",
		stage: "active",
		stageSince: 0,
		door: { override: "force_off" },
	};
	renderSpace("member");
	expect(screen.queryByText("Doors")).not.toBeInTheDocument();
});

test("staff sees the unlock card only, without a Rules tab", () => {
	me.value = { tier: "staff", stage: "active", stageSince: 0 };
	renderSpace("staff");
	expect(screen.queryByRole("tab", { name: "Rules" })).toBeNull();
	expect(screen.queryByText(/wi-?fi/i)).toBeNull();
	expect(screen.getByText("Doors")).toBeInTheDocument();
});

test("board members also get a Diagnostics tab", () => {
	renderSpace("board");
	expect(screen.getByRole("tab", { name: "Access" })).toBeInTheDocument();
	expect(screen.getByRole("tab", { name: "Rules" })).toBeInTheDocument();
	expect(
		screen.getByRole("tab", { name: "Diagnostics" })
	).toBeInTheDocument();
});

// Ark keeps every tab panel mounted by default, so the door-health card used
// to fetch once at page load and show that reading whenever the tab was opened.
test("door health is fetched when the Diagnostics tab opens, not at page load", async () => {
	renderSpace("board");
	expect(doorHealthCalls.count).toBe(0);
	fireEvent.click(screen.getByRole("tab", { name: "Diagnostics" }));
	await waitFor(() => {
		expect(doorHealthCalls.count).toBe(1);
	});
	fireEvent.click(screen.getByRole("tab", { name: "Access" }));
	await waitFor(() => {
		expect(screen.getByRole("tab", { name: "Access" })).toHaveAttribute(
			"aria-selected",
			"true"
		);
	});
	fireEvent.click(screen.getByRole("tab", { name: "Diagnostics" }));
	await waitFor(() => {
		expect(doorHealthCalls.count).toBe(2);
	});
});

test("the rules search sits in the tab bar on the Rules tab only", async () => {
	renderSpace("member");
	expect(
		screen.queryByRole("searchbox", { name: RULES_SEARCH_LABEL })
	).toBeNull();
	fireEvent.click(screen.getByRole("tab", { name: "Rules" }));
	const search = await screen.findByRole("searchbox", {
		name: RULES_SEARCH_LABEL,
	});
	fireEvent.input(search, { target: { value: "dishwasher" } });
	await waitFor(() => {
		expect(screen.getAllByRole("listitem")).toHaveLength(1);
	});
});

test("a door key acts on the Access tab only", () => {
	me.value = { tier: "member", stage: "active", stageSince: 0 };
	renderSpace("member");
	fireEvent.keyDown(document, { key: "d" });
	expect(screen.getByText("Sending…")).toBeInTheDocument();
	cleanup();
	renderSpace("member", "/?tab=rules");
	fireEvent.keyDown(document, { key: "d" });
	expect(screen.queryByText("Sending…")).not.toBeInTheDocument();
});

test("a board member sees a TV tab and a member does not", () => {
	const board = renderSpace("board");
	expect(screen.getByRole("tab", { name: "TV" })).toBeInTheDocument();
	board.unmount();
	renderSpace("member");
	expect(screen.queryByRole("tab", { name: "TV" })).toBeNull();
});

test("a member who opens ?tab=tv lands on Access, with no TV panel", () => {
	renderSpace("member", "/?tab=tv");
	expect(screen.getByRole("tab", { name: "Access" })).toHaveAttribute(
		"aria-selected",
		"true"
	);
	expect(screen.queryByRole("button", { name: "Add slide" })).toBeNull();
});

test("the TV panel is mounted only while its tab is open", async () => {
	renderSpace("board");
	expect(screen.queryByRole("button", { name: "Add slide" })).toBeNull();
	fireEvent.click(screen.getByRole("tab", { name: "TV" }));
	expect(
		await screen.findByRole("button", { name: "Add slide" })
	).toBeInTheDocument();
	fireEvent.click(screen.getByRole("tab", { name: "Access" }));
	await waitFor(() => {
		expect(screen.queryByRole("button", { name: "Add slide" })).toBeNull();
	});
});

test("the TV tab shows the TV panel and not the diagnostics one", async () => {
	renderSpace("board", "/?tab=tv");
	expect(
		await screen.findByRole("button", { name: "Add slide" })
	).toBeInTheDocument();
	expect(doorHealthCalls.count).toBe(0);
});

test("View log: the board has it in the tab bar; a member gets none and no empty toolbar", () => {
	renderSpace("board");
	expect(
		screen.getByRole("button", { name: "View log" })
	).toBeInTheDocument();
	expect(everyToolbarHoldsAControl()).toBe(true);
	cleanup();
	renderSpace("member");
	expect(screen.queryByRole("button", { name: "View log" })).toBeNull();
	expect(everyToolbarHoldsAControl()).toBe(true);
});

test.each([
	["access", "/log?page=space"],
	["rules", "/log?page=space"],
	["diagnostics", "/log?page=space&module=door"],
	["tv", "/log?page=space&module=tv"],
])("View log on the %s tab opens the log it names", async (tab, expected) => {
	const { history } = renderSpace("board", `/?tab=${tab}`);
	fireEvent.click(screen.getByRole("button", { name: "View log" }));
	await waitFor(() => {
		expect(history?.get()).toBe(expected);
	});
});
