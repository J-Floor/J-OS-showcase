// @vitest-environment happy-dom
import { MemoryRouter, Route, createMemoryHistory } from "@solidjs/router";
import { cleanup, render, screen } from "@solidjs/testing-library";
import { getFunctionName, type FunctionReference } from "convex/server";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { useCan } from "../lib/ability.tsx";
import { expireUnusedUpdateBoot, markUpdateBoot } from "../lib/updateBoot.ts";
import { prefetchModule, whenModuleReady } from "../shell/prefetchModule.ts";

const [role, setRole] = createSignal<string>();
const [lastPath, setLastPath] = createSignal<string | null>();
type State = {
	session: { isPending: boolean; data: { user: { id: string } } | null };
	onboarding: { needsOnboarding: boolean } | undefined;
};

const state = vi.hoisted((): State => ({
	session: { isPending: false, data: null },
	onboarding: undefined,
}));

vi.mock("../lib/auth.ts", () => ({
	authClient: { useSession: () => () => state.session },
}));
// The real shared/data/convex builds a ConvexClient from VITE_CONVEX_URL at module
// load, which is unset under test.
vi.mock("../shared/data/convex.ts", () => ({
	convex: {},
	ottPending: () => false,
	bindConvexAuth: () => {},
}));
vi.mock("./useRole.ts", () => ({
	useRole: () => ({ data: role }),
}));
vi.mock("../shared/data/useQuery.ts", () => ({
	useQuery: (query: FunctionReference<"query">) =>
		getFunctionName(query) === "people:getLastPath"
			? { data: lastPath }
			: { data: () => state.onboarding },
}));
vi.mock("../shared/data/queryKeeper.ts", () => ({
	isKeeperActive: () => true,
}));
vi.mock("../shell/prefetchModule.ts", () => ({
	prefetchModule: vi.fn(),
	whenModuleReady: vi.fn(),
}));
vi.mock("../shell/NoAccess.tsx", () => ({
	NoAccess: () => <p>no access</p>,
}));
import { RoleGate } from "./index.tsx";
import { SPLASH_MIN_MS, SPLASH_PAGE_CAP_MS } from "./useBootSplash.ts";

function deferredPage() {
	let resolve!: () => void;
	const promise = new Promise<void>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

const SIGNED_IN = { isPending: false, data: { user: { id: "person-1" } } };

beforeEach(() => {
	vi.useFakeTimers();
	state.session = { isPending: false, data: null };
	setRole(undefined);
	setLastPath(null);
	vi.clearAllMocks();
	vi.mocked(whenModuleReady).mockResolvedValue(undefined);
	state.onboarding = undefined;
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

function Child() {
	const can = useCan();
	return <p data-tasks={String(can.I("view").the("Tasks"))}>app</p>;
}

function renderGate(url = "/") {
	const history = createMemoryHistory();
	history.set({ value: url, replace: true });
	render(() => (
		<MemoryRouter
			history={history}
			root={(props) => {
				expireUnusedUpdateBoot();
				return props.children;
			}}
		>
			<Route
				path={["/", "/tv/pair", "/space", "/tasks"]}
				component={() => (
					<RoleGate>
						<Child />
					</RoleGate>
				)}
			/>
			<Route path="/signin" component={() => <p>sign in page</p>} />
			<Route
				path="/onboarding"
				component={() => <p>onboarding page</p>}
			/>
		</MemoryRouter>
	));
	return history;
}

function expectSplashOnly() {
	expect(
		document.querySelector('[data-logo-part="frame"]')
	).toBeInTheDocument();
	expect(screen.queryByText("app")).not.toBeInTheDocument();
	expect(screen.queryByText("no access")).not.toBeInTheDocument();
}

test("keeps the splash while the session is pending", async () => {
	state.session = { isPending: true, data: null };
	const history = renderGate();
	await vi.advanceTimersByTimeAsync(SPLASH_MIN_MS * 2);
	expectSplashOnly();
	expect(history.get()).toBe("/");
});

test("sends a signed-out visitor to /signin without showing the app", async () => {
	const history = renderGate();
	await vi.advanceTimersByTimeAsync(0);
	expect(history.get()).toBe("/signin");
	expect(screen.getByText("sign in page")).toBeInTheDocument();
	expect(screen.queryByText("app")).not.toBeInTheDocument();
});

test("a signed-out visit to the TV pairing link returns there after sign-in", async () => {
	const history = renderGate("/tv/pair?code=abc");
	await vi.advanceTimersByTimeAsync(0);
	expect(history.get()).toBe(
		`/signin?next=${encodeURIComponent("/tv/pair?code=abc")}`
	);
});

test("keeps the splash for a signed-in user whose role has not loaded", async () => {
	state.session = SIGNED_IN;
	state.onboarding = { needsOnboarding: false };
	const history = renderGate();
	await vi.advanceTimersByTimeAsync(SPLASH_MIN_MS * 2);
	expectSplashOnly();
	expect(history.get()).toBe("/");
});

test("sends a user who still needs onboarding to /onboarding", async () => {
	state.session = SIGNED_IN;
	setRole("member");
	state.onboarding = { needsOnboarding: true };
	const history = renderGate();
	await vi.advanceTimersByTimeAsync(SPLASH_MIN_MS);
	expect(prefetchModule).not.toHaveBeenCalled();
	expect(history.get()).toBe("/onboarding");
	expect(screen.getByText("onboarding page")).toBeInTheDocument();
	expect(screen.queryByText("app")).not.toBeInTheDocument();
});

test("shows no-access for a signed-in user without an access tier", async () => {
	state.session = SIGNED_IN;
	setRole("none");
	state.onboarding = { needsOnboarding: false };
	renderGate();
	await vi.advanceTimersByTimeAsync(SPLASH_MIN_MS);
	expect(prefetchModule).not.toHaveBeenCalled();
	expect(screen.getByText("no access")).toBeInTheDocument();
	expect(screen.queryByText("app")).not.toBeInTheDocument();
});

test("renders the app for an access tier once the splash minimum has passed", async () => {
	state.session = SIGNED_IN;
	setRole("member");
	state.onboarding = { needsOnboarding: false };
	const history = renderGate();
	expect(document.querySelector("clipPath")).toBeInTheDocument();
	await vi.advanceTimersByTimeAsync(SPLASH_MIN_MS - 1);
	expectSplashOnly();
	await vi.advanceTimersByTimeAsync(1);
	expect(screen.getByText("app")).toBeInTheDocument();
	expect(
		document.querySelector('[data-logo-part="frame"]')
	).not.toBeInTheDocument();
	expect(history.get()).toBe("/");
});

function renderMember(url = "/") {
	state.session = SIGNED_IN;
	setRole("member");
	state.onboarding = { needsOnboarding: false };
	return renderGate(url);
}

test("waits beyond the minimum for a module page", async () => {
	const page = deferredPage();
	vi.mocked(whenModuleReady).mockReturnValue(page.promise);
	renderMember("/space");
	expect(prefetchModule).toHaveBeenCalledWith(
		expect.objectContaining({ path: "/space" }),
		expect.anything()
	);
	await vi.advanceTimersByTimeAsync(SPLASH_MIN_MS);
	expectSplashOnly();
	page.resolve();
	await vi.advanceTimersByTimeAsync(0);
	expect(screen.getByText("app")).toBeInTheDocument();
});

test.each(["/space", undefined])(
	"caps the wait from the gate decision with last path %s",
	async (path) => {
		setLastPath(path);
		vi.mocked(whenModuleReady).mockReturnValue(new Promise(() => {}));
		renderMember();
		await vi.advanceTimersByTimeAsync(SPLASH_PAGE_CAP_MS - 1);
		expectSplashOnly();
		await vi.advanceTimersByTimeAsync(1);
		expect(screen.getByText("app")).toBeInTheDocument();
	}
);

test.each([
	["/space", "/space"],
	[null, "/community"],
])("warms the landing page for %s", (path, expected) => {
	setLastPath(path);
	renderMember();
	expect(prefetchModule).toHaveBeenCalledWith(
		expect.objectContaining({ path: expected }),
		expect.anything()
	);
});

test.each(["/tasks", "/tv/pair"])(
	"only waits for the animation on %s",
	async (path) => {
		vi.mocked(whenModuleReady).mockReturnValue(new Promise(() => {}));
		renderMember(path);
		await vi.advanceTimersByTimeAsync(SPLASH_MIN_MS - 1);
		expectSplashOnly();
		await vi.advanceTimersByTimeAsync(1);
		expect(screen.getByText("app")).toBeInTheDocument();
		expect(prefetchModule).not.toHaveBeenCalled();
	}
);

test("ignores a superseded page finishing", async () => {
	const oldPage = deferredPage();
	vi.mocked(whenModuleReady)
		.mockReturnValueOnce(oldPage.promise)
		.mockReturnValue(new Promise(() => {}));
	renderMember();
	setLastPath("/space");
	oldPage.resolve();
	await vi.advanceTimersByTimeAsync(SPLASH_MIN_MS);
	expectSplashOnly();
});

test("updates permissions in place after the splash lifts", async () => {
	renderMember();
	await vi.advanceTimersByTimeAsync(SPLASH_MIN_MS);
	const child = screen.getByText("app");
	expect(child).toHaveAttribute("data-tasks", "false");
	setRole("board");
	expect(
		document.querySelector('[data-logo-part="frame"]')
	).not.toBeInTheDocument();
	expect(screen.getByText("app")).toBe(child);
	expect(child).toHaveAttribute("data-tasks", "true");
});

test("drops readiness when the target changes before the minimum", async () => {
	vi.mocked(whenModuleReady)
		.mockResolvedValueOnce(undefined)
		.mockReturnValue(new Promise(() => {}));
	renderMember();
	await vi.advanceTimersByTimeAsync(1);
	setLastPath("/space");
	await vi.advanceTimersByTimeAsync(SPLASH_MIN_MS - 1);
	expectSplashOnly();
});

test("paints a completed logo before a warm update resumes", async () => {
	markUpdateBoot();
	renderMember("/space");
	await vi.advanceTimersByTimeAsync(16);
	expectSplashOnly();
	expect(document.querySelector("clipPath")).not.toBeInTheDocument();
	await vi.advanceTimersByTimeAsync(16);
	expect(screen.getByText("app")).toBeInTheDocument();
});

test("a cold update still waits for the page cap", async () => {
	markUpdateBoot();
	vi.mocked(whenModuleReady).mockReturnValue(deferredPage().promise);
	renderMember("/space");
	await vi.advanceTimersByTimeAsync(SPLASH_PAGE_CAP_MS - 1);
	expectSplashOnly();
	expect(document.querySelector("clipPath")).not.toBeInTheDocument();
	await vi.advanceTimersByTimeAsync(1);
	expect(screen.getByText("app")).toBeInTheDocument();
});

test.each([0, 16])(
	"disposing the gate after %i ms cancels the pending resume frame",
	async (elapsed) => {
		markUpdateBoot();
		state.session = { isPending: true, data: null };
		renderGate();
		await vi.advanceTimersByTimeAsync(elapsed);
		expectSplashOnly();
		expect(vi.getTimerCount()).toBeGreaterThan(0);
		cleanup();
		expect(vi.getTimerCount()).toBe(0);
	}
);

test("a signed-out update goes straight to sign-in", async () => {
	markUpdateBoot();
	const history = renderGate();
	await vi.advanceTimersByTimeAsync(0);
	expect(history.get()).toBe("/signin");
});

test("an update on a public page does not skip growth on later sign-in", async () => {
	markUpdateBoot();
	const history = renderMember("/signin");
	await vi.advanceTimersByTimeAsync(0);
	expect(screen.getByText("sign in page")).toBeInTheDocument();
	history.set({ value: "/space", replace: true });
	await vi.advanceTimersByTimeAsync(32);
	expectSplashOnly();
	expect(document.querySelector("clipPath")).toBeInTheDocument();
});
