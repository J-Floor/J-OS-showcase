// @vitest-environment happy-dom
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, expect, test, vi } from "vitest";

const { logViewProps } = vi.hoisted(() => ({
	logViewProps: [] as unknown[],
}));

// The log itself has its own tests. Here it is a stub that records the
// source the tab hands it, so the test pins the door filter.
vi.mock("../../shared/log/LogView.tsx", () => ({
	LogView: (props: { source: unknown; emptyTitle?: string }) => {
		logViewProps.push(props);
		return <div data-testid="log-view" />;
	},
}));

vi.mock("./LockHealthCard.tsx", () => ({
	LockHealthCard: () => <div data-testid="lock-health" />,
}));

import { DiagnosticsTab } from "./DiagnosticsTab.tsx";

afterEach(() => {
	cleanup();
	logViewProps.length = 0;
});

test("keeps the lock health card above the shared log", () => {
	render(() => <DiagnosticsTab />);
	expect(screen.getByTestId("lock-health")).toBeInTheDocument();
	expect(screen.getByTestId("log-view")).toBeInTheDocument();
});

test("shows the log filtered to the door module", () => {
	render(() => <DiagnosticsTab />);
	expect(logViewProps).toEqual([
		expect.objectContaining({
			source: { filter: { module: "door" } },
		}),
	]);
});

test("Open in log links to the full log filtered to the door module", () => {
	render(() => <DiagnosticsTab />);
	const link = screen.getByRole("link", { name: "Open in log" });
	expect(link).toHaveAttribute("href", "/log?module=door");
});
