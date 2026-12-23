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
import { SPLASH_PAGE_CAP_MS } from "./useBootSplash.ts";

// 700 ms of growth finishes on the 44th fake 16 ms frame.
const FAST_BOOT_MS = 904;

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
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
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
	await vi.advanceTimersByTimeAsync(FAST_BOOT_MS * 2);
	expectSplashOnly();
	expectProgress(0.05);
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
	await vi.advanceTimersByTimeAsync(FAST_BOOT_MS * 2);
	expectSplashOnly();
	expect(history.get()).toBe("/");
});

test("sends a user who still needs onboarding to /onboarding", async () => {
	state.session = SIGNED_IN;
	setRole("member");
	state.onboarding = { needsOnboarding: true };
	const history = renderGate();
	await vi.advanceTimersByTimeAsync(FAST_BOOT_MS);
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
	await vi.advanceTimersByTimeAsync(FAST_BOOT_MS);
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
	await vi.advanceTimersByTimeAsync(FAST_BOOT_MS - 1);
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
	await vi.advanceTimersByTimeAsync(FAST_BOOT_MS);
	expectSplashOnly();
	page.resolve();
	await vi.advanceTimersByTimeAsync(200);
	expectSplashOnly();
	await vi.advanceTimersByTimeAsync(FAST_BOOT_MS);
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
		expectSplashOnly();
		await vi.advanceTimersByTimeAsync(FAST_BOOT_MS);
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
		await vi.advanceTimersByTimeAsync(FAST_BOOT_MS - 1);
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
	vi.mocked(whenModuleReady).mock.calls[0]?.[2]?.();
	oldPage.resolve();
	await vi.advanceTimersByTimeAsync(FAST_BOOT_MS);
	expectProgress(0.55);
	expectSplashOnly();
});

test("updates permissions in place after the splash lifts", async () => {
	renderMember();
	await vi.advanceTimersByTimeAsync(FAST_BOOT_MS);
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
	await vi.advanceTimersByTimeAsync(FAST_BOOT_MS - 1);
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

function expectProgress(value: number) {
	const clip = document.querySelector(
		'[data-logo-part="frame"] clipPath rect'
	);
	expect(clip).toBeInTheDocument();
	expect(Number(clip?.getAttribute("y"))).toBeCloseTo(296 * (1 - value));
}

test("reduced motion follows milestones and holds the full mark for 200 ms", async () => {
	vi.stubGlobal("matchMedia", () => ({ matches: true }));
	const page = deferredPage();
	vi.mocked(whenModuleReady).mockReturnValue(page.promise);
	state.session = SIGNED_IN;
	state.onboarding = { needsOnboarding: false };
	setLastPath(undefined);
	renderGate();
	expectProgress(0.25);
	setRole("member");
	expectProgress(0.45);
	setLastPath("/space");
	expectProgress(0.55);
	vi.mocked(whenModuleReady).mock.calls[0]?.[2]?.();
	expectProgress(0.75);
	page.resolve();
	await vi.advanceTimersByTimeAsync(199);
	expectProgress(1);
	expectSplashOnly();
	await vi.advanceTimersByTimeAsync(1);
	expect(screen.getByText("app")).toBeInTheDocument();
});

test("changing pages during the hold waits for the replacement without replaying growth", async () => {
	const next = deferredPage();
	vi.mocked(whenModuleReady)
		.mockResolvedValueOnce(undefined)
		.mockReturnValue(next.promise);
	renderMember();
	await vi.advanceTimersByTimeAsync(800);
	expectProgress(1);
	setLastPath("/space");
	await vi.advanceTimersByTimeAsync(200);
	expectSplashOnly();
	expectProgress(1);
	next.resolve();
	await vi.advanceTimersByTimeAsync(0);
	expect(screen.getByText("app")).toBeInTheDocument();
});

test("the original deadline releases growth even across page changes", async () => {
	vi.stubGlobal("matchMedia", () => ({ matches: true }));
	vi.mocked(whenModuleReady).mockReturnValue(deferredPage().promise);
	renderMember();
	await vi.advanceTimersByTimeAsync(SPLASH_PAGE_CAP_MS - 1);
	setLastPath("/space");
	expectProgress(0.55);
	await vi.advanceTimersByTimeAsync(1);
	expectProgress(1);
	setLastPath(null);
	await vi.advanceTimersByTimeAsync(199);
	expectSplashOnly();
	await vi.advanceTimersByTimeAsync(1);
	expect(screen.getByText("app")).toBeInTheDocument();
});

test("disposing during the hold clears the hold and deadline timers", async () => {
	renderMember();
	await vi.advanceTimersByTimeAsync(800);
	expectProgress(1);
	cleanup();
	expect(vi.getTimerCount()).toBe(0);
});

test("revoking access during the hold never mounts the app", async () => {
	renderMember();
	await vi.advanceTimersByTimeAsync(800);
	setRole("none");
	await vi.advanceTimersByTimeAsync(104);
	expect(screen.queryByText("app")).not.toBeInTheDocument();
	expect(screen.getByText("no access")).toBeInTheDocument();
});

test.each([96, 400])(
	"a new page replaces the growth target after %i ms",
	async (elapsed) => {
		const next = deferredPage();
		vi.mocked(whenModuleReady)
			.mockResolvedValueOnce(undefined)
			.mockReturnValue(next.promise);
		renderMember();
		await vi.advanceTimersByTimeAsync(elapsed);
		const clip = document.querySelector(
			'[data-logo-part="frame"] clipPath rect'
		);
		const displayed = 1 - Number(clip?.getAttribute("y")) / 296;
		expect(displayed).toBeGreaterThan(0);
		expect(displayed).toBeLessThan(1);
		setLastPath("/space");
		await vi.advanceTimersByTimeAsync(800);
		expectProgress(Math.max(displayed, 0.55));
		expectSplashOnly();
		next.resolve();
		await vi.advanceTimersByTimeAsync(200);
		expectSplashOnly();
		await vi.advanceTimersByTimeAsync(500);
		expect(screen.getByText("app")).toBeInTheDocument();
	}
);

function stubOnline(isOnline: boolean) {
	vi.spyOn(navigator, "onLine", "get").mockReturnValue(isOnline);
}

test("explains a boot that makes no progress, first by percent, then by connection", async () => {
	state.session = SIGNED_IN;
	renderGate();
	const status = screen.getByRole("status");
	await vi.advanceTimersByTimeAsync(1999);
	expect(status).toHaveTextContent(/^$/u);
	await vi.advanceTimersByTimeAsync(1);
	expect(status).toHaveTextContent(/^Loading · 25%$/u);
	await vi.advanceTimersByTimeAsync(5999);
	expect(status).toHaveTextContent(/^Loading · 25%$/u);
	await vi.advanceTimersByTimeAsync(1);
	expect(status).toHaveTextContent("Your connection seems slow");
});

test("the hint goes once the gate decides, and the page cap shows none", async () => {
	vi.mocked(whenModuleReady).mockReturnValue(deferredPage().promise);
	state.session = SIGNED_IN;
	state.onboarding = { needsOnboarding: false };
	renderGate("/space");
	await vi.advanceTimersByTimeAsync(2000);
	const status = screen.getByRole("status");
	expect(status).toHaveTextContent("Loading · 25%");
	setRole("member");
	expect(status).toHaveTextContent(/^$/u);
	await vi.advanceTimersByTimeAsync(SPLASH_PAGE_CAP_MS);
	expectSplashOnly();
	expect(status).toHaveTextContent(/^$/u);
});

test("a full logo after an update waits without a percent", async () => {
	markUpdateBoot();
	state.session = { isPending: true, data: null };
	renderGate();
	await vi.advanceTimersByTimeAsync(2000);
	expect(screen.getByRole("status")).toHaveTextContent(/^Loading…$/u);
});

test("says at once that the device is offline, until it is back online", async () => {
	stubOnline(false);
	state.session = { isPending: true, data: null };
	renderGate();
	const status = screen.getByRole("status");
	expect(status).toHaveTextContent("You’re offline");
	window.dispatchEvent(new Event("online"));
	expect(status).toHaveTextContent(/^$/u);
	await vi.advanceTimersByTimeAsync(2000);
	expect(status).toHaveTextContent("Loading · 5%");
	window.dispatchEvent(new Event("offline"));
	expect(status).toHaveTextContent("You’re offline");
	cleanup();
	expect(vi.getTimerCount()).toBe(0);
});
