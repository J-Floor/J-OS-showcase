// @vitest-environment happy-dom
import { MemoryRouter, Route, createMemoryHistory } from "@solidjs/router";
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, expect, test, vi } from "vitest";

const state = vi.hoisted((): { session: object } => ({ session: {} }));

vi.mock("../../lib/auth.ts", () => ({
	authClient: { useSession: () => () => state.session },
}));
vi.mock("../../shared/data/convex.ts", () => ({ ottPending: () => false }));
vi.mock("./OnboardingWizard.tsx", () => ({
	OnboardingWizard: () => <p>wizard</p>,
}));
import { OnboardingRoute } from "./OnboardingRoute.tsx";

afterEach(cleanup);

test.each([
	["a network failure", new TypeError("Failed to fetch"), "/onboarding"],
	["no session", null, "/signin"],
])("%s leaves the visitor on the right page", async (_name, error, path) => {
	state.session = { isPending: false, data: null, error };
	const history = createMemoryHistory();
	history.set({ value: "/onboarding", replace: true });
	render(() => (
		<MemoryRouter history={history}>
			<Route path="/onboarding" component={OnboardingRoute} />
			<Route path="/signin" component={() => <p>sign in page</p>} />
		</MemoryRouter>
	));
	// A redirect lands a few microtasks after the render.
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(history.get()).toBe(path);
	expect(screen.queryByText("wizard")).not.toBeInTheDocument();
});
