// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, expect, test, vi } from "vitest";
afterEach(cleanup);

vi.mock("./tabs/TasksTab.tsx", () => ({
	TasksTab: () => <div>tasks-tab</div>,
}));
vi.mock("./tabs/ProjectsTab.tsx", () => ({
	ProjectsTab: () => <div>projects-tab</div>,
}));

import {
	everyToolbarHoldsAControl,
	renderAs,
} from "../../../test-stubs/renderAs.tsx";
import { type Role } from "../../lib/ability.tsx";

import { TasksPage } from "./TasksPage.tsx";

// MemoryRouter is required because TasksPage now uses useSearchParams to keep
// the active tab in the URL.
function renderPage(role: Role) {
	return renderAs(role, () => <TasksPage />, { at: "/" });
}

test("board sees both tab triggers", () => {
	renderPage("board");
	expect(screen.getByText("Tasks")).toBeInTheDocument();
	expect(screen.getByText("Projects")).toBeInTheDocument();
});

test("member sees no tabs (permission denied)", () => {
	renderPage("member");
	expect(screen.queryByText("Projects")).not.toBeInTheDocument();
});

test("View log: the board has it in the tab bar; core sees the page without it, and no empty toolbar", () => {
	renderPage("board");
	expect(
		screen.getByRole("button", { name: "View log" })
	).toBeInTheDocument();
	expect(everyToolbarHoldsAControl()).toBe(true);
	cleanup();
	// Tasks is open to core and up, not to members: a member sees no tabs, so
	// the toolbar check would hold for nothing. Core renders the page.
	renderPage("core");
	expect(screen.getByText("Tasks")).toBeInTheDocument();
	expect(screen.queryByRole("button", { name: "View log" })).toBeNull();
	expect(everyToolbarHoldsAControl()).toBe(true);
});

test("View log opens the tasks log", async () => {
	const { history } = renderPage("board");
	fireEvent.click(screen.getByRole("button", { name: "View log" }));
	await waitFor(() => {
		expect(history?.get()).toBe("/log?page=tasks");
	});
});
