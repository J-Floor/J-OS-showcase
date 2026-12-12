// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, test, vi } from "vitest";

import { askToDiscard } from "../../../../test-stubs/askToDiscard.ts";
import { sheetSkeleton } from "../../../../test-stubs/morphKeys.tsx";
import { flushMicrotasks } from "../../../../test-stubs/uiHelpers.ts";

afterEach(() => {
	cleanup();
	mutate.mockClear();
});

// Mock convex-solidjs so TaskSheet's useTaskActions doesn't need a ConvexProvider.
// The board-only view badge reads a query these tests do not serve.
vi.mock("../../../shared/log/LogView.tsx", () => ({
	LogView: (props: { source: unknown }) => (
		<output data-testid="log-view">{JSON.stringify(props.source)}</output>
	),
}));

vi.mock("../../../shared/views/ViewCount.tsx");

const { mutate } = vi.hoisted(() => ({
	mutate: vi.fn().mockResolvedValue(undefined),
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
	useProjects: () => ({ data: () => [] }),
}));

import { renderAs } from "../../../../test-stubs/renderAs.tsx";
import type { Task } from "../data/tasksData.tsx";

import { TaskSheet } from "./TaskSheet.tsx";

const task = {
	_id: "task-1",
	_creationTime: 0,
	title: "Fix the bug",
	status: "backlog",
	assigneeIds: [],
} as never;

describe("TaskSheet nav prop", () => {
	test("renders Previous and Next buttons when nav is provided", () => {
		const onPrev = vi.fn();
		const onNext = vi.fn();
		renderAs("board", () => (
			<TaskSheet
				open
				onOpenChange={() => {}}
				task={task}
				nav={{
					hasPrev: () => true,
					hasNext: () => true,
					onPrev,
					onNext,
				}}
			/>
		));
		expect(
			screen.getByRole("button", { name: /previous/i })
		).toBeInTheDocument();
		expect(
			screen.getByRole("button", { name: /next/i })
		).toBeInTheDocument();
	});

	test("calls onPrev / onNext when buttons are clicked", () => {
		const onPrev = vi.fn();
		const onNext = vi.fn();
		renderAs("board", () => (
			<TaskSheet
				open
				onOpenChange={() => {}}
				task={task}
				nav={{
					hasPrev: () => true,
					hasNext: () => true,
					onPrev,
					onNext,
				}}
			/>
		));
		fireEvent.click(screen.getByRole("button", { name: /previous/i }));
		expect(onPrev).toHaveBeenCalledTimes(1);
		fireEvent.click(screen.getByRole("button", { name: /next/i }));
		expect(onNext).toHaveBeenCalledTimes(1);
	});

	test("nav buttons are absent when nav prop is not provided", () => {
		renderAs("board", () => (
			<TaskSheet open onOpenChange={() => {}} task={task} />
		));
		expect(
			screen.queryByRole("button", { name: /previous/i })
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: /next/i })
		).not.toBeInTheDocument();
	});
});

// --- tri-state: create / loading / loaded --------------------------------

test("loading: shows a skeleton, not the create form or the 'New task' title", () => {
	renderAs("board", () => <TaskSheet open onOpenChange={() => {}} loading />);
	expect(screen.queryByText("New task")).toBeNull();
	expect(screen.queryByLabelText("Title")).toBeNull();
	expect(screen.queryByRole("button", { name: /Create task/ })).toBeNull();
	expect(sheetSkeleton()).toBeInTheDocument();
	expect(screen.getByText("Assignees")).toBeInTheDocument();
});

test("loading with a task also set (stale-during-refetch) still shows the skeleton, not the title", () => {
	renderAs("board", () => (
		<TaskSheet open onOpenChange={() => {}} task={task} loading />
	));
	expect(screen.queryByDisplayValue("Fix the bug")).toBeNull();
	expect(screen.queryByText("Task")).toBeNull();
});

test("create: a typed title asks before Escape throws it away", async () => {
	const onOpenChange = vi.fn();
	renderAs("board", () => <TaskSheet open onOpenChange={onOpenChange} />);
	fireEvent.input(screen.getByLabelText("Title"), {
		target: { value: "Fix the bug" },
	});
	const sheet = screen.getByRole("dialog", { name: "New task" });
	await askToDiscard(sheet, "Discard new task?");
	expect(onOpenChange).not.toHaveBeenCalled();
});

test("no task, not loading: shows the create form and 'New task' title", () => {
	renderAs("board", () => <TaskSheet open onOpenChange={() => {}} />);
	expect(screen.getByText("New task")).toBeInTheDocument();
	expect(screen.getByLabelText("Title")).toBeInTheDocument();
	expect(
		screen.getByRole("button", { name: /Create task/ })
	).toBeInTheDocument();
});

// --- commit contract: saves happen on commit, the title is required ------

const otherTask = {
	_id: "task-2",
	_creationTime: 0,
	title: "Other task",
	status: "backlog",
	assigneeIds: [],
} as never;

function titleField(): HTMLInputElement {
	return screen.getByLabelText<HTMLInputElement>(/Title/);
}

test("typing a title and pausing sends no update until a commit", () => {
	vi.useFakeTimers();
	try {
		renderAs("board", () => (
			<TaskSheet open onOpenChange={() => {}} task={task} />
		));
		fireEvent.input(titleField(), { target: { value: "Renamed" } });
		vi.advanceTimersByTime(500);
		expect(mutate).not.toHaveBeenCalled();
	} finally {
		vi.useRealTimers();
	}
});

test("blur sends one update with the trimmed title", () => {
	renderAs("board", () => (
		<TaskSheet open onOpenChange={() => {}} task={task} />
	));
	fireEvent.input(titleField(), { target: { value: "  Renamed  " } });
	fireEvent.blur(titleField());
	expect(mutate).toHaveBeenCalledOnce();
	expect(mutate).toHaveBeenCalledWith(
		expect.objectContaining({ id: "task-1", title: "Renamed" })
	);
});

test("Enter sends the typed title", () => {
	renderAs("board", () => (
		<TaskSheet open onOpenChange={() => {}} task={task} />
	));
	fireEvent.input(titleField(), { target: { value: "Renamed" } });
	fireEvent.keyDown(titleField(), { key: "Enter" });
	expect(mutate).toHaveBeenCalledOnce();
	expect(mutate).toHaveBeenCalledWith(
		expect.objectContaining({ id: "task-1", title: "Renamed" })
	);
});

test("a cleared title sends nothing on blur and shows Required.", () => {
	renderAs("board", () => (
		<TaskSheet open onOpenChange={() => {}} task={task} />
	));
	fireEvent.input(titleField(), { target: { value: "" } });
	fireEvent.blur(titleField());
	expect(mutate).not.toHaveBeenCalled();
	expect(screen.getByText("Required.")).toBeInTheDocument();
});

test("create: the Create button is enabled as soon as a title is typed", () => {
	renderAs("board", () => <TaskSheet open onOpenChange={() => {}} />);
	const create = screen.getByRole("button", { name: /Create task/ });
	expect(create).toBeDisabled();
	fireEvent.input(titleField(), { target: { value: "Write the report" } });
	expect(screen.getByRole("button", { name: /Create task/ })).toBeEnabled();
});

test("create: Mod+Enter in the description creates the task with that description", () => {
	renderAs("board", () => <TaskSheet open onOpenChange={() => {}} />);
	fireEvent.input(titleField(), { target: { value: "Write the report" } });
	const description = screen.getByLabelText("Description");
	fireEvent.input(description, { target: { value: "Q3 numbers" } });
	fireEvent.keyDown(description, { key: "Enter", ctrlKey: true });
	expect(mutate).toHaveBeenCalledOnce();
	expect(mutate).toHaveBeenCalledWith(
		expect.objectContaining({
			title: "Write the report",
			description: "Q3 numbers",
		})
	);
});

test("a typed title is committed to its task when the sheet is closed", () => {
	const onOpenChange = vi.fn();
	renderAs("board", () => (
		<TaskSheet open onOpenChange={onOpenChange} task={task} />
	));
	titleField().focus();
	fireEvent.input(titleField(), { target: { value: "Renamed" } });
	// Moving to the close button blurs the title, which commits it.
	const close = screen.getByRole("button", { name: /close/i });
	close.focus();
	fireEvent.click(close);
	expect(mutate).toHaveBeenCalledOnce();
	expect(mutate).toHaveBeenCalledWith(
		expect.objectContaining({ id: "task-1", title: "Renamed" })
	);
});

test("a dirty title is saved to its own task when the sheet switches to another", async () => {
	const [current, setCurrent] = createSignal<Task>(task);
	renderAs("board", () => (
		<TaskSheet open onOpenChange={() => {}} task={current()} />
	));
	fireEvent.input(titleField(), { target: { value: "Typed here" } });
	setCurrent(otherTask);
	await flushMicrotasks();
	expect(mutate).toHaveBeenCalledOnce();
	expect(mutate).toHaveBeenCalledWith(
		expect.objectContaining({ id: "task-1", title: "Typed here" })
	);
	expect(titleField()).toHaveValue("Other task");
});

test("a typed description, blurred, sends one update", () => {
	renderAs("board", () => (
		<TaskSheet open onOpenChange={() => {}} task={task} />
	));
	const description = screen.getByLabelText("Description");
	fireEvent.input(description, {
		target: { value: "Gutter on the north side" },
	});
	fireEvent.blur(description);
	expect(mutate).toHaveBeenCalledOnce();
	expect(mutate).toHaveBeenCalledWith(
		expect.objectContaining({
			id: "task-1",
			description: "Gutter on the north side",
		})
	);
});

const described = {
	_id: "task-1",
	_creationTime: 0,
	title: "Fix the bug",
	status: "backlog",
	assigneeIds: [],
	description: "Old note",
} as never;

test("a cleared description sends description: null", () => {
	renderAs("board", () => (
		<TaskSheet open onOpenChange={() => {}} task={described} />
	));
	const description = screen.getByLabelText("Description");
	fireEvent.input(description, { target: { value: "" } });
	fireEvent.blur(description);
	expect(mutate).toHaveBeenCalledOnce();
	expect(mutate).toHaveBeenCalledWith(
		expect.objectContaining({ id: "task-1", description: null })
	);
});

test("a dirty create title is not saved to a task the sheet switches to", () => {
	const [current, setCurrent] = createSignal<Task | undefined>(undefined);
	renderAs("board", () => (
		<TaskSheet open onOpenChange={() => {}} task={current()} />
	));
	fireEvent.input(titleField(), { target: { value: "Draft" } });
	setCurrent(otherTask);
	expect(mutate).not.toHaveBeenCalled();
	expect(titleField()).toHaveValue("Other task");
});

/** Every render here is a board: the Log section is board-only. */

describe("History in the activity log", () => {
	test("the board sees the record's log, with a link to it there", () => {
		renderAs("board", () => (
			<TaskSheet open onOpenChange={() => {}} task={task} />
		));
		expect(
			screen.getByRole("button", { name: "History" })
		).toBeInTheDocument();
		expect(screen.queryByTestId("log-view")).toBeNull();
	});

	test("a member sees no History section", () => {
		renderAs("member", () => (
			<TaskSheet open onOpenChange={() => {}} task={task} />
		));
		expect(screen.queryByRole("button", { name: "History" })).toBeNull();
		expect(screen.queryByTestId("log-view")).toBeNull();
	});
});
