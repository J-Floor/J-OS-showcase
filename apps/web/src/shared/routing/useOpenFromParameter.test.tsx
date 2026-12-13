// @vitest-environment happy-dom
import { MemoryRouter, Route, createMemoryHistory } from "@solidjs/router";
import { cleanup, render, waitFor } from "@solidjs/testing-library";
import { afterEach, expect, test, vi } from "vitest";

import { useOpenFromParameter } from "./useOpenFromParameter.ts";

afterEach(() => {
	cleanup();
});

function hostWith(open: () => void, value: string) {
	return function Host() {
		useOpenFromParameter("sheet", value, open);
		return <p>page</p>;
	};
}

function renderAt(url: string, open: () => void, value = "open") {
	const history = createMemoryHistory();
	history.set({ value: url, replace: true });
	render(() => (
		<MemoryRouter history={history}>
			<Route
				path="*"
				component={hostWith(open, value)}
				info={{ title: "Page" }}
			/>
		</MemoryRouter>
	));
	return history;
}

test("a matching param opens and is stripped, keeping the other params", async () => {
	const open = vi.fn();
	const history = renderAt("/tasks?a=1&sheet=open", open);
	await waitFor(() => {
		expect(history.get()).toBe("/tasks?a=1");
	});
	expect(open).toHaveBeenCalledOnce();
});

test("a param with another value does nothing", () => {
	const open = vi.fn();
	const history = renderAt("/tasks?sheet=closed", open);
	expect(open).not.toHaveBeenCalled();
	expect(history.get()).toBe("/tasks?sheet=closed");
});

test("without the param nothing opens", () => {
	const open = vi.fn();
	renderAt("/tasks", open);
	expect(open).not.toHaveBeenCalled();
});

test("a titleless route opens but keeps the param, as a redirect would", async () => {
	const open = vi.fn();
	const history = createMemoryHistory();
	history.set({ value: "/tasks?sheet=open", replace: true });
	render(() => (
		<MemoryRouter history={history}>
			<Route path="*" component={hostWith(open, "open")} />
		</MemoryRouter>
	));
	await waitFor(() => {
		expect(open).toHaveBeenCalledOnce();
	});
	expect(history.get()).toBe("/tasks?sheet=open");
});
