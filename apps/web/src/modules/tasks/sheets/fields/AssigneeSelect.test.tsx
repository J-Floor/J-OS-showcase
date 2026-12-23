// @vitest-environment happy-dom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import { err } from "neverthrow";
import { createSignal } from "solid-js";
import { afterEach, expect, test, vi } from "vitest";

import { flushMicrotasks } from "../../../../../test-stubs/uiHelpers.ts";

import { AssigneeSelect } from "./AssigneeSelect.tsx";

afterEach(cleanup);

const PEOPLE = [
	{ _id: "p1", firstName: "Ada", lastName: "Lovelace" } as never,
	{ _id: "p2", firstName: "Alan", lastName: "Turing" } as never,
];

/** The ids the control shows as picked, read from its native select. */
function selectedIds(): string[] {
	return [...document.querySelectorAll<HTMLOptionElement>("select option")]
		.filter((option) => option.selected)
		.map((option) => option.value);
}

/** Opens the list and picks one person (a multi-select toggles). */
async function pick(name: string): Promise<void> {
	fireEvent.click(screen.getByRole("combobox"));
	fireEvent.click(await screen.findByRole("option", { name }));
}

test("the picks commit once, when the list closes", async () => {
	const onCommit = vi.fn();
	render(() => (
		<AssigneeSelect
			label="Assignees"
			people={PEOPLE}
			value={["p1"] as never}
			onCommit={onCommit}
		/>
	));
	await pick("Alan Turing");
	fireEvent.click(
		await screen.findByRole("option", { name: "Ada Lovelace" })
	);
	expect(onCommit).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("combobox"));
	await waitFor(() => {
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(["p2"], undefined);
	});
});

test("a list closed with picks in it still commits them on unmount", async () => {
	const onCommit = vi.fn();
	const view = render(() => (
		<AssigneeSelect
			label="Assignees"
			people={PEOPLE}
			value={[] as never}
			onCommit={onCommit}
		/>
	));
	await pick("Ada Lovelace");
	view.unmount();
	expect(onCommit).toHaveBeenCalledExactlyOnceWith(["p1"], undefined);
});

test("a pick made under one task commits to that task after the switch", async () => {
	const onCommit = vi.fn();
	const [taskId, setTaskId] = createSignal("task-1");
	render(() => (
		<AssigneeSelect
			label="Assignees"
			people={PEOPLE}
			value={[] as never}
			resetKey={taskId()}
			onCommit={onCommit}
		/>
	));
	await pick("Ada Lovelace");
	setTaskId("task-2");
	await flushMicrotasks();
	expect(onCommit).toHaveBeenCalledExactlyOnceWith(["p1"], "task-1");
});

test("a refused save reverts the picks to the saved assignees", async () => {
	const onCommit = vi.fn(() => Promise.resolve(err({ message: "Refused." })));
	render(() => (
		<AssigneeSelect
			label="Assignees"
			people={PEOPLE}
			value={["p1"] as never}
			onCommit={onCommit}
		/>
	));
	await pick("Alan Turing");
	fireEvent.click(screen.getByRole("combobox"));
	await waitFor(() => {
		expect(onCommit).toHaveBeenCalledOnce();
	});
	// The hidden native select mirrors the shown picks.
	await waitFor(() => {
		expect(selectedIds()).toEqual(["p1"]);
	});
});
