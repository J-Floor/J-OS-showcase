// @vitest-environment happy-dom
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, expect, test, vi } from "vitest";

import type { Id } from "../../../convex/_generated/dataModel";
import type { LogPatch } from "../../shared/log/logModel.ts";

const { logViewProps, filterBar } = vi.hoisted(() => ({
	logViewProps: [] as unknown[],
	filterBar: {
		props: undefined as
			| { hideModules?: boolean; onChange: (patch: LogPatch) => void }
			| undefined,
	},
}));

// The log and its filter bar have their own tests. Here the log is a stub
// that records the source the tab hands it, and the bar a stub that hands
// the test its onChange, so the test pins the door filter.
vi.mock("../../shared/log/LogView.tsx", () => ({
	LogView: (props: { source: unknown; emptyTitle?: string }) => {
		logViewProps.push(props);
		return <div data-testid="log-view" />;
	},
}));
vi.mock("../../shared/log/LogFilters.tsx", () => ({
	LogFilters: (props: {
		hideModules?: boolean;
		onChange: (patch: LogPatch) => void;
	}) => {
		filterBar.props = props;
		return <div data-testid="log-filters" />;
	},
}));
vi.mock("../../shared/data/useQuery.ts", () => ({
	useQuery: () => ({ data: () => [] }),
}));
vi.mock("./LockHealthCard.tsx", () => ({
	LockHealthCard: () => <div data-testid="lock-health" />,
}));

import { DiagnosticsTab } from "./DiagnosticsTab.tsx";

afterEach(() => {
	cleanup();
	logViewProps.length = 0;
});

function lastSource(): unknown {
	return (logViewProps.at(-1) as { source: unknown }).source;
}

test("keeps the lock health card above the filter bar and the shared log", () => {
	render(() => <DiagnosticsTab />);
	expect(screen.getByTestId("lock-health")).toBeInTheDocument();
	expect(screen.getByTestId("log-filters")).toBeInTheDocument();
	expect(screen.getByTestId("log-view")).toBeInTheDocument();
});

test("shows the log filtered to the door module, with no module chips", () => {
	render(() => <DiagnosticsTab />);
	expect(lastSource()).toEqual({ filter: { module: "door" } });
	expect(filterBar.props?.hideModules).toBe(true);
});

test("a filter change narrows the door log and never leaves the door module", () => {
	render(() => <DiagnosticsTab />);
	filterBar.props?.onChange({
		actor: "p1" as Id<"people">,
		module: undefined,
	});
	expect(lastSource()).toEqual({
		filter: { module: "door", actor: "p1" },
	});
	expect(screen.getByRole("link", { name: "Open all logs" })).toHaveAttribute(
		"href",
		"/log?module=door&actor=p1"
	);
});

test("Open all logs links to the full log filtered to the door module", () => {
	render(() => <DiagnosticsTab />);
	expect(screen.getByRole("link", { name: "Open all logs" })).toHaveAttribute(
		"href",
		"/log?module=door"
	);
});
