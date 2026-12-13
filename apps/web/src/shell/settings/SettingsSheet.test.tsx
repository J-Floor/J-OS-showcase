// @vitest-environment happy-dom
import { JFloorProvider } from "@j-os/design-system";
import { MemoryRouter, Route, createMemoryHistory } from "@solidjs/router";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import { afterEach, expect, test, vi } from "vitest";

vi.mock("../../modules/cli/entity.ts", () => ({
	CliSessions: () => <p>sessions list</p>,
}));

import { AbilityProvider } from "../../lib/ability.tsx";

import { SettingsButton, SettingsHost } from "./SettingsSheet.tsx";
import { isSettingsOpen, setSettingsOpen } from "./settingsState.ts";

afterEach(() => {
	cleanup();
	setSettingsOpen(false);
});

function renderAt(url: string) {
	const history = createMemoryHistory();
	history.set({ value: url, replace: true });
	render(() => (
		<JFloorProvider>
			<MemoryRouter history={history}>
				<Route
					path="*"
					component={SettingsHost}
					info={{ title: "Page" }}
				/>
			</MemoryRouter>
		</JFloorProvider>
	));
	return history;
}

test("?settings=security opens the Settings sheet and removes the param", async () => {
	const history = renderAt("/tasks?settings=security");
	expect(
		await screen.findByRole("heading", { name: "Settings" })
	).toBeInTheDocument();
	expect(screen.getByText("Sign-in and security")).toBeInTheDocument();
	await waitFor(() => {
		expect(history.get()).toMatch(/^\/tasks\??$/);
	});
});

test("without the param the sheet stays shut", () => {
	renderAt("/tasks");
	expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
	expect(isSettingsOpen()).toBe(false);
});

test("the topbar gear opens the sheet for board", () => {
	render(() => (
		<JFloorProvider>
			<AbilityProvider role="board">
				<SettingsButton />
			</AbilityProvider>
		</JFloorProvider>
	));
	fireEvent.click(screen.getByRole("button", { name: "Settings" }));
	expect(isSettingsOpen()).toBe(true);
});

test("non-board sees no gear", () => {
	render(() => (
		<JFloorProvider>
			<AbilityProvider role="member">
				<SettingsButton />
			</AbilityProvider>
		</JFloorProvider>
	));
	expect(
		screen.queryByRole("button", { name: "Settings" })
	).not.toBeInTheDocument();
});
