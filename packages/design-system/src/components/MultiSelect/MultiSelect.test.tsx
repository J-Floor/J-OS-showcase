import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { err } from "neverthrow";
import { createSignal, For } from "solid-js";
import { describe, expect, test, vi } from "vitest";

import { Select } from "../Select/Select.tsx";

import { MultiSelect } from "./MultiSelect.tsx";

// jsdom workaround: zag's Select calls element.scrollTo when the list opens.
if (!(Element.prototype as { scrollTo?: unknown }).scrollTo) {
	Element.prototype.scrollTo = () => {};
}

const VALUES = ["a", "b", "c"] as const;

function options() {
	return (
		<>
			<Select.Option value="a">A</Select.Option>
			<Select.Option value="b">B</Select.Option>
			<Select.Option value="c">C</Select.Option>
		</>
	);
}

function trigger(): HTMLElement {
	return screen.getByRole("combobox");
}

/** Opens the list when it is closed, then waits for zag to show it. */
async function open(): Promise<void> {
	if (trigger().getAttribute("aria-expanded") !== "true") {
		fireEvent.click(trigger());
	}
	await screen.findByRole("listbox");
}

/** Closes the list with its trigger, which zag reads as an open change. */
async function close(): Promise<void> {
	fireEvent.click(trigger());
	await waitFor(() => {
		expect(trigger()).toHaveAttribute("aria-expanded", "false");
	});
}

/** Presses Escape on the open list: zag closes it on the document. */
async function escape(): Promise<void> {
	await open();
	fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" });
	await waitFor(() => {
		expect(trigger()).toHaveAttribute("aria-expanded", "false");
	});
}

async function toggle(label: string): Promise<void> {
	await open();
	fireEvent.click(screen.getByRole("option", { name: label }));
}

async function flush(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("MultiSelect", () => {
	test("a pick edits the draft: nothing is committed while the list is open", async () => {
		const onCommit = vi.fn();
		render(() => (
			<MultiSelect
				label="L"
				value={["a"]}
				values={VALUES}
				onCommit={onCommit}
			>
				{options()}
			</MultiSelect>
		));
		await toggle("B");
		await toggle("C");
		await flush();
		expect(onCommit).not.toHaveBeenCalled();
		expect(screen.getByRole("option", { name: "C" })).toHaveAttribute(
			"aria-selected",
			"true"
		);
	});

	test("Tab out of an open list closes it and commits the picks once", async () => {
		const onCommit = vi.fn();
		render(() => (
			<>
				<MultiSelect
					label="L"
					value={["a"]}
					values={VALUES}
					onCommit={onCommit}
				>
					{options()}
				</MultiSelect>
				<button type="button">elsewhere</button>
			</>
		));
		await toggle("B");
		// zag moves focus into the list in a frame; the Tab comes after it.
		await new Promise((resolve) => setTimeout(resolve, 50));
		fireEvent.keyDown(screen.getByRole("listbox"), { key: "Tab" });
		await waitFor(() => {
			expect(trigger()).toHaveAttribute("aria-expanded", "false");
		});
		screen.getByRole("button", { name: "elsewhere" }).focus();
		await flush();
		expect(onCommit.mock.calls).toEqual([[["a", "b"], undefined]]);
	});

	test("closing the list commits the picks once", async () => {
		const onCommit = vi.fn();
		render(() => (
			<MultiSelect
				label="L"
				value={["a"]}
				values={VALUES}
				onCommit={onCommit}
			>
				{options()}
			</MultiSelect>
		));
		await toggle("B");
		await toggle("C");
		await close();
		await waitFor(() => {
			expect(onCommit.mock.calls).toEqual([[["a", "b", "c"], undefined]]);
		});
	});

	test("closing a list with no change commits nothing", async () => {
		const onCommit = vi.fn();
		render(() => (
			<MultiSelect
				label="L"
				value={["a"]}
				values={VALUES}
				onCommit={onCommit}
			>
				{options()}
			</MultiSelect>
		));
		await open();
		await close();
		await flush();
		expect(onCommit).not.toHaveBeenCalled();
	});

	test("Escape reverts the picks and closes, with no commit", async () => {
		const onCommit = vi.fn();
		render(() => (
			<MultiSelect
				label="L"
				value={["a"]}
				values={VALUES}
				onCommit={onCommit}
			>
				{options()}
			</MultiSelect>
		));
		await toggle("B");
		await escape();
		await flush();
		expect(onCommit).not.toHaveBeenCalled();
		await open();
		expect(screen.getByRole("option", { name: "B" })).toHaveAttribute(
			"aria-selected",
			"false"
		);
	});

	test("picks made on an open list commit when the sheet unmounts", async () => {
		const onCommit = vi.fn();
		const { unmount } = render(() => (
			<MultiSelect
				label="L"
				value={["a"]}
				values={VALUES}
				onCommit={onCommit}
			>
				{options()}
			</MultiSelect>
		));
		await toggle("C");
		unmount();
		expect(onCommit.mock.calls).toEqual([[["a", "c"], undefined]]);
	});

	test("a refused save reverts the field to the committed picks", async () => {
		render(() => (
			<MultiSelect
				label="L"
				value={["a"]}
				values={VALUES}
				onCommit={() => Promise.resolve(err({ message: "No." }))}
			>
				{options()}
			</MultiSelect>
		));
		await toggle("B");
		await close();
		await waitFor(() => {
			expect(screen.getByRole("option", { name: "B" })).toHaveAttribute(
				"aria-selected",
				"false"
			);
		});
	});

	test("a resetKey change commits the dirty picks under the key they began on", async () => {
		const onCommit = vi.fn();
		const [key, setKey] = createSignal("row-1");
		render(() => (
			<MultiSelect
				label="L"
				value={["a"]}
				values={VALUES}
				resetKey={key()}
				onCommit={onCommit}
			>
				{options()}
			</MultiSelect>
		));
		await toggle("B");
		setKey("row-2");
		await waitFor(() => {
			expect(onCommit.mock.calls).toEqual([[["a", "b"], "row-1"]]);
		});
	});

	test("an unchanged set of picks is not sent", async () => {
		const onCommit = vi.fn();
		render(() => (
			<MultiSelect
				label="L"
				value={["a", "b"]}
				values={VALUES}
				onCommit={onCommit}
			>
				{options()}
			</MultiSelect>
		));
		await toggle("C");
		await toggle("C");
		await close();
		await flush();
		expect(onCommit).not.toHaveBeenCalled();
	});

	describe("Tab out of the list", () => {
		test("Tab from the open list lands on the next field, and the picks commit once", async () => {
			const onCommit = vi.fn();
			render(() => (
				<>
					<MultiSelect
						label="L"
						value={["a"]}
						values={VALUES}
						onCommit={onCommit}
					>
						{options()}
					</MultiSelect>
					<button type="button">second</button>
				</>
			));
			await toggle("B");
			// zag moves focus into the list in a frame; the Tab comes after it.
			await new Promise((resolve) => setTimeout(resolve, 50));
			fireEvent.keyDown(screen.getByRole("listbox"), { key: "Tab" });
			await new Promise((resolve) => setTimeout(resolve, 50));
			expect(
				screen.getByRole("button", { name: "second" })
			).toHaveFocus();
			expect(onCommit.mock.calls).toEqual([[["a", "b"], undefined]]);
		});
	});

	test("a value set before its options exist shows its label once they arrive", async () => {
		const [rows, setRows] = createSignal<
			{ value: string; label: string }[]
		>([]);
		render(() => (
			<MultiSelect label="Letters" value={["b"]} values={VALUES}>
				<For each={rows()}>
					{(row) => (
						<Select.Option value={row.value}>
							{row.label}
						</Select.Option>
					)}
				</For>
			</MultiSelect>
		));
		setRows([
			{ value: "a", label: "A" },
			{ value: "b", label: "B" },
		]);
		await waitFor(() => {
			expect(screen.queryAllByText("B")).not.toHaveLength(0);
		});
	});
});
