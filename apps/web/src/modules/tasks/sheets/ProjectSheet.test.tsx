// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { describe, afterEach, expect, test, vi } from "vitest";

import { sheetSkeleton } from "../../../../test-stubs/morphKeys.tsx";
import { flushMicrotasks } from "../../../../test-stubs/uiHelpers.ts";

afterEach(() => {
	cleanup();
	taskRows.current = undefined;
	projectRows.current = undefined;
	mutate.mockClear();
});

// Mock convex-solidjs so ProjectSheet's useProjectActions doesn't need a
// ConvexProvider. useMutation ignores its argument here, so the real
// generated api module (imported by tasksData.tsx) can load unmocked.
// The board-only view badge reads a query these tests do not serve.
vi.mock("../../../shared/log/LogView.tsx", () => ({
	LogView: (props: { source: unknown }) => (
		<output data-testid="log-view">{JSON.stringify(props.source)}</output>
	),
}));

vi.mock("../../../shared/views/ViewCount.tsx");

const { mutate, taskRows, projectRows } = vi.hoisted(() => ({
	mutate: vi.fn().mockResolvedValue(undefined),
	taskRows: { current: undefined as unknown[] | undefined },
	projectRows: { current: undefined as unknown[] | undefined },
}));

vi.mock("convex-solidjs", () => ({
	useMutation: () => ({ mutate }),
	useQuery: () => ({ data: () => {} }),
}));
vi.mock("../../../shared/data/boardLevel.tsx", () => ({
	useBoardLevel: () => ({ data: () => [] }),
}));
vi.mock("../data/tasksData.tsx", async (importOriginal) => ({
	...(await importOriginal<typeof import("../data/tasksData.tsx")>()),
	useProjects: () => ({ data: () => projectRows.current ?? [] }),
	useTasks: () => ({ data: () => taskRows.current }),
}));

import { renderAs } from "../../../../test-stubs/renderAs.tsx";

import { ProjectSheet } from "./ProjectSheet.tsx";

const project = {
	_id: "project-1",
	_creationTime: 0,
	name: "Renovation",
	createdBy: "person1",
} as never;

// --- tri-state: create / loading / loaded --------------------------------

test("loading: shows a skeleton, not the create form or the 'New project' title", () => {
	renderAs("board", () => (
		<ProjectSheet
			open
			onOpenChange={() => {}}
			onTaskClick={() => {}}
			loading
		/>
	));
	expect(screen.queryByText("New project")).toBeNull();
	expect(screen.queryByPlaceholderText("Project name")).toBeNull();
	expect(screen.queryByRole("button", { name: /Create project/ })).toBeNull();
	expect(sheetSkeleton()).toBeInTheDocument();
	expect(screen.getByText("Leader")).toBeInTheDocument();
});

test("loading with a project also set (stale-during-refetch) still shows the skeleton, not the name", () => {
	renderAs("board", () => (
		<ProjectSheet
			open
			onOpenChange={() => {}}
			onTaskClick={() => {}}
			project={project}
			loading
		/>
	));
	expect(screen.queryByDisplayValue("Renovation")).toBeNull();
	expect(screen.queryByText("Project")).toBeNull();
});

test("no project, not loading: shows the create form and 'New project' title", () => {
	renderAs("board", () => (
		<ProjectSheet open onOpenChange={() => {}} onTaskClick={() => {}} />
	));
	expect(screen.getByText("New project")).toBeInTheDocument();
	expect(screen.getByPlaceholderText("Project name")).toBeInTheDocument();
	expect(
		screen.getByRole("button", { name: /Create project/ })
	).toBeInTheDocument();
});

test("tasks undefined: shows a skeleton list, not 'No tasks yet.'", () => {
	renderAs("board", () => (
		<ProjectSheet
			open
			onOpenChange={() => {}}
			onTaskClick={() => {}}
			project={project}
		/>
	));
	expect(document.querySelector("[data-skeleton-list]")).toBeInTheDocument();
	expect(screen.queryByText("No tasks yet.")).toBeNull();
});

test("tasks empty: shows 'No tasks yet.'", () => {
	taskRows.current = [];
	renderAs("board", () => (
		<ProjectSheet
			open
			onOpenChange={() => {}}
			onTaskClick={() => {}}
			project={project}
		/>
	));
	expect(screen.getByText("No tasks yet.")).toBeInTheDocument();
	expect(document.querySelector("[data-skeleton-list]")).toBeNull();
});

test("on a page (no peek) a task click calls the tab's handler and leaves the URL alone", () => {
	taskRows.current = [
		{
			_id: "task-1",
			_creationTime: 0,
			title: "Fix the gutter",
			status: "backlog",
			assigneeIds: [],
			assigneeNames: [],
			projectId: "project-1",
		},
	];
	const onTaskClick = vi.fn();
	renderAs("board", () => (
		<ProjectSheet
			open
			onOpenChange={() => {}}
			project={project}
			onTaskClick={onTaskClick}
		/>
	));
	fireEvent.click(screen.getByText("Fix the gutter"));
	expect(onTaskClick).toHaveBeenCalledTimes(1);
	expect(onTaskClick).toHaveBeenCalledWith(
		expect.objectContaining({ _id: "task-1" })
	);
	expect(window.location.search).not.toContain("open=");
});

// --- commit contract: dates go as one patch, saves happen on commit -------

const START = "2026-03-10";
const END = "2026-03-20";

const dated = {
	_id: "project-1",
	_creationTime: 0,
	name: "Renovation",
	createdBy: "person1",
	startDate: Date.parse(START),
	endDate: Date.parse(END),
} as never;

const EDITABLE_SEGMENT = '[data-part="segment"][data-editable]';

/** Pastes an ISO date into the labelled DatePicker and commits it with Enter. */
async function pasteDate(labelText: string, iso: string): Promise<void> {
	const label = screen.getByText(labelText, {
		ignore: "script, style, [data-hidden]",
	});
	// The row holds the label and its own date field, and no other row's.
	let root: HTMLElement | null = label;
	while (root && !root.querySelector(EDITABLE_SEGMENT)) {
		root = root.parentElement;
	}
	const segment = root?.querySelector<HTMLElement>(EDITABLE_SEGMENT);
	if (!segment) throw new Error(`no date field for "${labelText}"`);
	segment.focus();
	fireEvent.paste(segment, {
		clipboardData: { getData: () => iso } as unknown as DataTransfer,
	});
	// Enter commits the typed date (a group blur would commit it too).
	fireEvent.keyDown(document.activeElement ?? segment, { key: "Enter" });
	await waitFor(() => {
		expect(mutate).toHaveBeenCalled();
	});
}

/** Types a date into the Start field's segments without leaving them. */
function typeStart(day: string, month: string, year: string): void {
	const [label] = screen.getAllByText("Start", { ignore: "script, style" });
	let root: HTMLElement | null = label;
	while (root && !root.querySelector(EDITABLE_SEGMENT)) {
		root = root.parentElement;
	}
	for (const [type, text] of [
		["day", day],
		["month", month],
		["year", year],
	] as const) {
		const element = root?.querySelector<HTMLElement>(
			`[data-part="segment"][data-type="${type}"]`
		);
		if (!element) throw new Error(`no ${type} segment for Start`);
		element.focus();
		for (const char of text) {
			fireEvent(
				element,
				new InputEvent("beforeinput", {
					data: char,
					inputType: "insertText",
					bubbles: true,
					cancelable: true,
				})
			);
		}
	}
}

function renderDated() {
	renderAs("board", () => (
		<ProjectSheet
			open
			onOpenChange={() => {}}
			onTaskClick={() => {}}
			project={dated}
		/>
	));
}

test("moving the start past the end sends one patch that moves both dates", async () => {
	renderDated();
	await pasteDate("Start", "2026-03-30");
	expect(mutate).toHaveBeenCalledOnce();
	expect(mutate).toHaveBeenCalledWith(
		expect.objectContaining({
			id: "project-1",
			startDate: Date.parse("2026-03-30"),
			endDate: Date.parse("2026-03-30"),
		})
	);
});

test("moving the end before the start sends one patch that moves both dates", async () => {
	renderDated();
	await pasteDate("End", "2026-03-05");
	expect(mutate).toHaveBeenCalledOnce();
	expect(mutate).toHaveBeenCalledWith(
		expect.objectContaining({
			id: "project-1",
			startDate: Date.parse("2026-03-05"),
			endDate: Date.parse("2026-03-05"),
		})
	);
});

test("moving the start inside the range sends only the start", async () => {
	renderDated();
	await pasteDate("Start", "2026-03-15");
	expect(mutate).toHaveBeenCalledOnce();
	expect(mutate).toHaveBeenCalledWith({
		id: "project-1",
		startDate: Date.parse("2026-03-15"),
	});
});

test("a typed name, blurred, sends one update with the trimmed name", () => {
	renderDated();
	const name = screen.getByLabelText<HTMLInputElement>(/Name/);
	fireEvent.input(name, { target: { value: "  Kitchen  " } });
	expect(mutate).not.toHaveBeenCalled();
	fireEvent.blur(name);
	expect(mutate).toHaveBeenCalledOnce();
	expect(mutate).toHaveBeenCalledWith(
		expect.objectContaining({ id: "project-1", name: "Kitchen" })
	);
});

test("a cleared name sends nothing on blur and shows Required.", () => {
	renderDated();
	const name = screen.getByLabelText<HTMLInputElement>(/Name/);
	fireEvent.input(name, { target: { value: "" } });
	fireEvent.blur(name);
	expect(mutate).not.toHaveBeenCalled();
	expect(screen.getByText("Required.")).toBeInTheDocument();
});

test("a dirty start saves from the dates of the project it began on, after a switch", async () => {
	const other = {
		_id: "project-2",
		_creationTime: 0,
		name: "Kitchen",
		createdBy: "person1",
		startDate: Date.parse("2026-03-01"),
		endDate: Date.parse("2026-03-12"),
	} as never;
	projectRows.current = [dated, other];
	const [current, setCurrent] = createSignal<unknown>(dated);
	renderAs("board", () => (
		<ProjectSheet
			open
			onOpenChange={() => {}}
			onTaskClick={() => {}}
			project={current() as never}
		/>
	));
	// Typed, not yet committed: the start is still a draft on project-1.
	typeStart("15", "03", "2026");
	// The date field reports its typed draft on the next tick, as a user's
	// switch of row would come after the typing.
	await new Promise((resolve) => {
		setTimeout(resolve, 0);
	});
	setCurrent(other);
	await flushMicrotasks();
	// project-1 ends on 2026-03-20 and project-2 on 2026-03-12: the drag and
	// the patch use project-1's dates, so only its start changes.
	expect(mutate).toHaveBeenCalledExactlyOnceWith({
		id: "project-1",
		startDate: Date.parse("2026-03-15"),
	});
	// project-1 ends on 2026-03-20 and project-2 on 2026-03-12: the drag and
	// the patch use project-1's dates, so only its start changes.
	await waitFor(() => {
		expect(mutate).toHaveBeenCalledExactlyOnceWith({
			id: "project-1",
			startDate: Date.parse("2026-03-15"),
		});
	});
});

/** Every render here is a board: the Log section is board-only. */

describe("History in the activity log", () => {
	test("the board sees the record's log, with a link to it there", () => {
		renderAs("board", () => (
			<ProjectSheet
				open
				onOpenChange={() => {}}
				onTaskClick={() => {}}
				project={project}
			/>
		));
		expect(
			screen.getByRole("button", { name: "History" })
		).toBeInTheDocument();
		expect(screen.queryByTestId("log-view")).toBeNull();
	});

	test("a member sees no History section", () => {
		renderAs("member", () => (
			<ProjectSheet
				open
				onOpenChange={() => {}}
				onTaskClick={() => {}}
				project={project}
			/>
		));
		expect(screen.queryByRole("button", { name: "History" })).toBeNull();
		expect(screen.queryByTestId("log-view")).toBeNull();
	});
});
