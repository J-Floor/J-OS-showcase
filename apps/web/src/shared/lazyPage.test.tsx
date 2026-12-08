// @vitest-environment happy-dom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import { createResource, type Component } from "solid-js";
import { afterEach, expect, test, vi } from "vitest";

import { lazyPage } from "./lazyPage.tsx";

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

function ContentPage() {
	return <p>Page content</p>;
}

function CachedPage() {
	return <p>Cached content</p>;
}

test("shows PageSkeleton until the loader resolves, then renders the page", async () => {
	let resolveLoad!: (component: Component) => void;
	const promise = new Promise<Component>((resolve) => {
		resolveLoad = resolve;
	});
	const LazyPage = lazyPage(() => promise);

	render(() => <LazyPage />);

	expect(
		document.querySelectorAll("[data-skeleton-row]").length
	).toBeGreaterThan(0);
	expect(screen.queryByText("Page content")).toBeNull();

	resolveLoad(ContentPage);

	await waitFor(() => {
		expect(screen.getByText("Page content")).toBeInTheDocument();
	});
	expect(document.querySelectorAll("[data-skeleton-row]")).toHaveLength(0);
});

test("a second mount after load renders the page synchronously, no skeleton", async () => {
	const LazyPage = lazyPage(() => Promise.resolve(CachedPage));

	const first = render(() => <LazyPage />);
	await waitFor(() => {
		expect(screen.getByText("Cached content")).toBeInTheDocument();
	});
	first.unmount();

	const second = render(() => <LazyPage />);
	// No `await` / `waitFor`: the cache already holds the component, so this
	// must be present on the very next synchronous read.
	expect(second.getByText("Cached content")).toBeInTheDocument();
	expect(
		second.container.querySelectorAll("[data-skeleton-row]")
	).toHaveLength(0);
});

test("a rejected loader shows the failure screen, and Retry re-imports", async () => {
	const load = vi
		.fn<() => Promise<Component>>()
		.mockRejectedValueOnce(new Error("chunk boom"))
		.mockResolvedValue(ContentPage);
	const LazyPage = lazyPage(load);

	render(() => <LazyPage />);

	await waitFor(() => {
		expect(screen.getByText("Something went wrong.")).toBeInTheDocument();
	});
	expect(
		screen.getByText(
			"This page didn't load. Check your connection and try again."
		)
	).toBeInTheDocument();
	expect(screen.queryByText("chunk boom")).not.toBeInTheDocument();

	fireEvent.click(screen.getByRole("button", { name: /Retry/ }));

	await waitFor(() => {
		expect(screen.getByText("Page content")).toBeInTheDocument();
	});
	expect(load).toHaveBeenCalledTimes(2);
});

// Regression for the review finding this loader replaces: a route-level
// `<Suspense>` re-enters its fallback whenever a Convex `useQuery` (a
// `createResource` under the hood) refetches, detaching the whole page DOM
// and dropping focus (see suspense-convex-loading-crash). `lazyPage` must
// never itself sit inside a Suspense boundary — verified here by mounting a
// page that reads its own `createResource`, focusing an input inside it,
// refetching, and asserting the exact same input element (and focus) survive.
// This test fails if `LazyPage`'s render is wrapped in `<Suspense>` (checked
// manually while writing this test, then reverted).
test("a resource refetch inside the page does not replace the page's DOM", async () => {
	let refetch!: ReturnType<typeof createResource<string>>[1]["refetch"];
	function Page() {
		const [data, { refetch: doRefetch }] = createResource(() =>
			Promise.resolve("v1")
		);
		refetch = doRefetch;
		return (
			<div>
				<input aria-label="focus target" />
				<p>{data()}</p>
			</div>
		);
	}
	const LazyPage = lazyPage(() => Promise.resolve(Page));

	render(() => <LazyPage />);
	await waitFor(() => {
		expect(screen.getByText("v1")).toBeInTheDocument();
	});

	const input = screen.getByLabelText("focus target");
	input.focus();
	expect(document.activeElement).toBe(input);

	await refetch();
	await waitFor(() => {
		expect(screen.getByText("v1")).toBeInTheDocument();
	});

	expect(input.isConnected).toBe(true);
	expect(document.activeElement).toBe(input);
});

test("preload() twice calls load once", async () => {
	const load = vi.fn(() => Promise.resolve(() => <p>x</p>));
	const LazyPage = lazyPage(load);
	await Promise.all([LazyPage.preload(), LazyPage.preload()]);
	expect(load).toHaveBeenCalledTimes(1);
});

test("a rejected preload is retried by the next preload()", async () => {
	const load = vi
		.fn<() => Promise<Component>>()
		.mockRejectedValueOnce(new Error("offline"))
		.mockResolvedValueOnce(() => <p>x</p>);
	const LazyPage = lazyPage(load);
	await expect(LazyPage.preload()).rejects.toThrow("offline");
	await LazyPage.preload();
	expect(load).toHaveBeenCalledTimes(2);
});
