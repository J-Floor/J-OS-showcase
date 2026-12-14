// @vitest-environment happy-dom
import {
	MemoryRouter,
	Route,
	createMemoryHistory,
	useLocation,
} from "@solidjs/router";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import { afterEach, describe, expect, test } from "vitest";

import { AbilityProvider } from "../../lib/ability.tsx";

import {
	CLI_APPROVE_PARAM,
	CLI_LOGIN_PARAM,
	CliHost,
	CliLegacyRedirect,
} from "./CliHost.tsx";

afterEach(() => {
	cleanup();
});

/** Shows where the router is, so a test can read the URL the app is on. */
function LocationProbe() {
	const location = useLocation();
	return (
		<div data-testid="location">{location.pathname + location.search}</div>
	);
}

/** A shell like the app's: a page underneath, the CLI host over it, and the
 *  old CLI link route. Flat routes, as the app's own are. */
function renderShell(url: string, role: "board" | "member") {
	const history = createMemoryHistory();
	history.set({ value: url });
	return render(() => (
		<MemoryRouter history={history}>
			<Route
				path="/cli/approve"
				component={() => (
					<CliLegacyRedirect param={CLI_APPROVE_PARAM} from="id" />
				)}
			/>
			<Route
				path="/cli/login"
				component={() => (
					<CliLegacyRedirect param={CLI_LOGIN_PARAM} from="code" />
				)}
			/>
			<Route
				path="/tasks"
				component={() => (
					<AbilityProvider role={role}>
						<div data-testid="page">Tasks page</div>
						<LocationProbe />
						<CliHost />
					</AbilityProvider>
				)}
			/>
			<Route
				path="/"
				component={() => (
					<AbilityProvider role={role}>
						<LocationProbe />
						<CliHost />
					</AbilityProvider>
				)}
			/>
		</MemoryRouter>
	));
}

describe("CliHost", () => {
	test("closing the overlay clears its parameter and keeps the page underneath mounted", async () => {
		renderShell("/tasks?cliApprove=", "board");
		const page = screen.getByTestId("page");
		expect(screen.getByText("Page not found.")).toBeInTheDocument();

		fireEvent.click(screen.getByRole("button", { name: /close/i }));

		await waitFor(() => {
			expect(screen.getByTestId("location").textContent).toBe("/tasks");
		});
		expect(screen.getByTestId("page")).toBe(page);
	});

	test("the old sign-in link replaces itself with the landing page and the sign-in parameter", async () => {
		renderShell("/cli/login?code=abc123", "member");
		await waitFor(() => {
			expect(screen.getByTestId("location").textContent).toBe(
				"/?cliLogin=abc123"
			);
		});
	});

	test("the old approval link replaces itself with the landing page and the overlay's parameter", async () => {
		renderShell("/cli/approve?id=abc", "member");
		await waitFor(() => {
			expect(screen.getByTestId("location").textContent).toBe(
				"/?cliApprove=abc"
			);
		});
		expect(
			screen.getByText(
				"Only board members and admins can approve CLI requests"
			)
		).toBeInTheDocument();
	});
});
